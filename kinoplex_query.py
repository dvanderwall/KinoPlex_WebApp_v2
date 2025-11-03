"""
KinoPlex Database Query Module
Provides efficient query functions for the Flask web application

This module handles all database interactions with optimized queries
that leverage the indexed structure for fast protein-based lookups.
"""

import sqlite3
import json
import pickle
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass
from contextlib import contextmanager


def decode_if_bytes(value):
    """
    Helper function to decode bytes to string if needed.
    SQLite can return TEXT fields as either bytes or str depending on the driver.
    This ensures we always get strings, which are JSON-serializable.

    Args:
        value: Any value that might be bytes

    Returns:
        Decoded string if input was bytes, otherwise returns input unchanged
    """
    if isinstance(value, bytes):
        return value.decode('utf-8')
    return value


def ensure_int(value):
    """
    Helper function to ensure a value is a proper Python integer.

    In some cases, SQLite returns INTEGER columns as bytes objects,
    particularly if pandas wrote the data with numpy/pandas dtypes.
    This function handles multiple possible representations and converts them to int.

    Args:
        value: A value that should be an integer

    Returns:
        Integer value, regardless of input format
    """
    if isinstance(value, int):
        # Already an integer, perfect
        return value
    elif isinstance(value, bytes):
        # Bytes could be a binary representation of an integer
        # This happens when pandas stores Int64 or numpy.int64 values
        import struct

        # Try different struct formats to find one that gives a sensible result
        # Position values should be small positive integers (typically 1-5000)

        if len(value) == 8:
            # Could be 64-bit integer
            # Try little-endian unsigned (most common on x86/x64)
            try:
                result = struct.unpack('<Q', value)[0]
                if 0 < result < 100000:  # Sanity check for protein positions
                    return int(result)
            except struct.error:
                pass

            # Try little-endian signed
            try:
                result = struct.unpack('<q', value)[0]
                if 0 < result < 100000:
                    return int(result)
            except struct.error:
                pass

            # Try big-endian unsigned
            try:
                result = struct.unpack('>Q', value)[0]
                if 0 < result < 100000:
                    return int(result)
            except struct.error:
                pass

        elif len(value) == 4:
            # Could be 32-bit integer
            try:
                result = struct.unpack('<I', value)[0]
                if 0 < result < 100000:
                    return int(result)
            except struct.error:
                pass

        # If struct unpacking didn't work, try to decode as string
        try:
            str_value = value.decode('utf-8')
            return int(str_value)
        except (UnicodeDecodeError, ValueError):
            pass

        # Last resort: raise an informative error
        raise ValueError(f"Cannot convert bytes to int: {value!r} (length: {len(value)})")
    else:
        # For any other type, try to convert directly
        return int(value)


@dataclass
class PhosphoSite:
    """Data class representing a phosphorylation site with all predictions"""
    uniprot: str
    gene_symbol: Optional[str]
    site: str
    position: int
    known_positive: bool
    predicted_prob_raw: float
    predicted_prob_calibrated: float
    fdr_05: bool
    fdr_02: bool
    fdr_01: bool
    kinase_scores: Optional[Dict[str, float]] = None
    residue_type: str = 'S'  # S, T, or Y - inferred from kinase data


class KinoPlexQuery:
    """
    Efficient query interface for KinoPlex database.

    This class provides methods to query phosphorylation sites and kinase
    specificity data with optimized SQL queries that use the indexed columns.
    """

    def __init__(self, db_path='kinoplex.db'):
        """
        Initialize query interface.

        Args:
            db_path: Path to the SQLite database
        """
        self.db_path = db_path

    @contextmanager
    def get_connection(self):
        """Context manager for database connections"""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row  # Enable column access by name
        try:
            yield conn
        finally:
            conn.close()

    def search_proteins(self, query: str) -> List[Dict[str, str]]:
        """
        Search for proteins matching a query string.

        This searches both UniProt IDs and gene symbols, allowing users
        to query by either identifier. The search is case-insensitive.

        Args:
            query: Search string (partial match supported)

        Returns:
            List of matching proteins with their identifiers
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Search in both uniprot and gene_symbol fields
            # Use DISTINCT to avoid duplicates from multiple sites
            cursor.execute('''
                SELECT DISTINCT uniprot, gene_symbol
                FROM phospho_competency
                WHERE LOWER(uniprot) LIKE LOWER(?)
                   OR LOWER(gene_symbol) LIKE LOWER(?)
                ORDER BY gene_symbol, uniprot
                LIMIT 50
            ''', (f'%{query}%', f'%{query}%'))

            results = []
            for row in cursor.fetchall():
                results.append({
                    'uniprot': row['uniprot'],
                    'gene_symbol': row['gene_symbol'] or 'N/A'
                })

            return results

    def get_protein_info(self, identifier: str) -> Optional[Dict[str, str]]:
        """
        Get basic information about a protein.

        Args:
            identifier: UniProt ID or gene symbol

        Returns:
            Dictionary with protein information or None if not found
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Try to find by uniprot first, then by gene symbol
            cursor.execute('''
                SELECT DISTINCT uniprot, gene_symbol
                FROM phospho_competency
                WHERE uniprot = ? OR LOWER(gene_symbol) = LOWER(?)
                LIMIT 1
            ''', (identifier, identifier))

            row = cursor.fetchone()
            if row:
                return {
                    'uniprot': row['uniprot'],
                    'gene_symbol': row['gene_symbol'] or 'N/A'
                }
            return None

    def get_phospho_sites(self, identifier: str) -> List[PhosphoSite]:
        """
        Retrieve all phosphorylation sites for a protein.

        This is the core query function that returns all sites with their
        phosphorylation competency predictions. Results are automatically
        sorted by position for sequential visualization.

        NOTE: This retrieves S/T sites from phospho_competency table.
        Y sites are retrieved separately since they exist only in y_kinase_specificity.

        Args:
            identifier: UniProt ID or gene symbol

        Returns:
            List of PhosphoSite objects sorted by position
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Query uses indexed columns for fast lookup
            # Results ordered by position for linear visualization
            cursor.execute('''
                SELECT 
                    uniprot,
                    gene_symbol,
                    site,
                    position,
                    known_positive,
                    predicted_prob_raw,
                    predicted_prob_calibrated,
                    predicted_calibrated_fdr_05,
                    predicted_calibrated_fdr_02,
                    predicted_calibrated_fdr_01
                FROM phospho_competency
                WHERE uniprot = ? OR LOWER(gene_symbol) = LOWER(?)
                ORDER BY position
            ''', (identifier, identifier))

            sites = []
            for row in cursor.fetchall():
                site = PhosphoSite(
                    uniprot=decode_if_bytes(row['uniprot']),
                    gene_symbol=decode_if_bytes(row['gene_symbol']),
                    site=decode_if_bytes(row['site']),
                    position=ensure_int(row['position']),  # Convert bytes to int if needed
                    known_positive=bool(row['known_positive']),
                    predicted_prob_raw=row['predicted_prob_raw'],
                    predicted_prob_calibrated=row['predicted_prob_calibrated'],
                    fdr_05=bool(row['predicted_calibrated_fdr_05']),
                    fdr_02=bool(row['predicted_calibrated_fdr_02']),
                    fdr_01=bool(row['predicted_calibrated_fdr_01'])
                )
                sites.append(site)

            return sites

    def get_tyrosine_sites(self, identifier: str) -> List[PhosphoSite]:
        """
        Retrieve tyrosine phosphorylation sites for a protein.

        Tyrosine sites exist in the y_kinase_specificity table but not in
        phospho_competency (they don't have phosphocompetency predictions).
        This function creates PhosphoSite objects for them with default values.

        Args:
            identifier: UniProt ID or gene symbol

        Returns:
            List of PhosphoSite objects for tyrosine sites
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Get Y sites from the kinase specificity table
            cursor.execute('''
                SELECT DISTINCT
                    uniprot,
                    gene_symbol,
                    site,
                    position
                FROM y_kinase_specificity
                WHERE uniprot = ? OR LOWER(gene_symbol) = LOWER(?)
                ORDER BY position
            ''', (identifier, identifier))

            sites = []
            for row in cursor.fetchall():
                # Create PhosphoSite with default/null values for prediction fields
                # since Y sites don't have phosphocompetency predictions
                site = PhosphoSite(
                    uniprot=decode_if_bytes(row['uniprot']),
                    gene_symbol=decode_if_bytes(row['gene_symbol']),
                    site=decode_if_bytes(row['site']),
                    position=ensure_int(row['position']),
                    known_positive=False,  # Could check against known Y sites if data available
                    predicted_prob_raw=0.0,  # No prediction available
                    predicted_prob_calibrated=0.0,  # No prediction available
                    fdr_05=False,  # No FDR threshold data
                    fdr_02=False,
                    fdr_01=False
                )
                sites.append(site)

            return sites

    def get_kinase_specificity(self, identifier: str,
                               position: int) -> Optional[Dict[str, float]]:
        """
        Get kinase specificity scores for a specific site.

        NOTE: This method is kept for backward compatibility but is inefficient
        when called repeatedly. Use get_all_kinase_specificity() for bulk retrieval.

        Args:
            identifier: UniProt ID or gene symbol
            position: Position of the phosphorylation site

        Returns:
            Dictionary mapping kinase names to percentile scores
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            # First check S/T kinases
            cursor.execute('''
                SELECT kinase_data
                FROM st_kinase_specificity
                WHERE (uniprot = ? OR LOWER(gene_symbol) = LOWER(?))
                  AND position = ?
            ''', (identifier, identifier, position))

            row = cursor.fetchone()
            if row:
                return json.loads(row['kinase_data'])

            # If not found, check Y kinases
            cursor.execute('''
                SELECT kinase_data
                FROM y_kinase_specificity
                WHERE (uniprot = ? OR LOWER(gene_symbol) = LOWER(?))
                  AND position = ?
            ''', (identifier, identifier, position))

            row = cursor.fetchone()
            if row:
                return json.loads(row['kinase_data'])

            return None

    def get_all_kinase_specificity(self, identifier: str) -> Dict[int, Dict[str, float]]:
        """
        Get kinase specificity scores for ALL sites of a protein in bulk.

        This is much more efficient than calling get_kinase_specificity() repeatedly
        because it retrieves all kinase data in just two queries instead of 2N queries.

        Args:
            identifier: UniProt ID or gene symbol

        Returns:
            Dictionary mapping position -> kinase scores
            Example: {14: {'AKT1': 75.3, 'GSK3B': 42.1, ...}, 29: {...}, ...}
        """
        def clean_kinase_dict(kinase_dict):
            """
            Ensure all keys and values in kinase dictionary are proper Python types.
            JSON parsing can sometimes leave bytes objects if the source was bytes.
            """
            cleaned = {}
            for key, value in kinase_dict.items():
                # Ensure keys are strings
                clean_key = decode_if_bytes(key) if isinstance(key, bytes) else str(key)
                # Ensure values are floats
                clean_value = float(value)
                cleaned[clean_key] = clean_value
            return cleaned

        kinase_data = {}

        with self.get_connection() as conn:
            cursor = conn.cursor()

            # Get all S/T kinase data for this protein in ONE query
            cursor.execute('''
                SELECT position, kinase_data
                FROM st_kinase_specificity
                WHERE uniprot = ? OR LOWER(gene_symbol) = LOWER(?)
            ''', (identifier, identifier))

            for row in cursor.fetchall():
                # Position might be bytes - convert to proper integer
                position = ensure_int(row['position'])

                # Handle both bytes and string data from SQLite
                # SQLite TEXT fields can be returned as either bytes or str
                kinase_json = row['kinase_data']
                kinase_json = decode_if_bytes(kinase_json)

                # Parse JSON and clean any remaining bytes
                parsed_dict = json.loads(kinase_json)
                kinase_data[position] = clean_kinase_dict(parsed_dict)

            # Get all Y kinase data for this protein in ONE query
            cursor.execute('''
                SELECT position, kinase_data
                FROM y_kinase_specificity
                WHERE uniprot = ? OR LOWER(gene_symbol) = LOWER(?)
            ''', (identifier, identifier))

            for row in cursor.fetchall():
                # Position might be bytes - convert to proper integer
                position = ensure_int(row['position'])

                # Handle both bytes and string data from SQLite
                kinase_json = row['kinase_data']
                kinase_json = decode_if_bytes(kinase_json)

                # Parse JSON and clean any remaining bytes
                # Y kinase data for tyrosine sites
                # This will either add new positions or shouldn't conflict
                # since S/T and Y sites shouldn't overlap
                parsed_dict = json.loads(kinase_json)
                kinase_data[position] = clean_kinase_dict(parsed_dict)

        return kinase_data

    def get_complete_protein_data(self, identifier: str) -> Optional[Dict]:
        """
        Get all data for a protein including phospho sites and kinase specificity.

        This retrieves BOTH S/T sites (from phospho_competency) AND Y sites (from
        y_kinase_specificity), merges them, and adds kinase specificity for all.

        Residue type (S, T, or Y) is inferred from which kinase table has data:
        - Sites with st_kinase data are S or T
        - Sites with y_kinase data are Y

        Args:
            identifier: UniProt ID or gene symbol

        Returns:
            Dictionary with protein info, all phospho sites (S/T/Y), and kinase data
        """
        # Get S/T sites from phospho_competency (QUERY 1)
        st_sites = self.get_phospho_sites(identifier)

        # Get Y sites from y_kinase_specificity (QUERY 2 - part of this)
        y_sites = self.get_tyrosine_sites(identifier)

        # Combine all sites
        all_sites = st_sites + y_sites

        # If no sites found, protein doesn't exist
        if not all_sites:
            return None

        # Sort by position for visualization
        all_sites.sort(key=lambda s: s.position)

        # Extract protein info from the first site
        first_site = all_sites[0]
        protein_info = {
            'uniprot': first_site.uniprot,
            'gene_symbol': first_site.gene_symbol or 'N/A'
        }

        # Get ALL kinase specificity data for this protein in bulk (QUERIES 2 and 3)
        # This retrieves kinase data from both S/T and Y tables
        all_kinase_data = self.get_all_kinase_specificity(first_site.uniprot)

        # Match kinase data to sites and infer residue type
        # This happens in memory, which is very fast
        for site in all_sites:
            site.kinase_scores = all_kinase_data.get(site.position, None)

            # Infer residue type from which kinase table has data
            # This is more reliable than parsing site identifiers
            if site.kinase_scores:
                # Check if this position appears in Y kinase data by seeing if it's in y_sites
                is_tyrosine = any(y.position == site.position for y in y_sites)
                if is_tyrosine:
                    site.residue_type = 'Y'
                else:
                    # S/T site - we could parse the site ID to distinguish S vs T
                    # For now, mark as 'S' (most common)
                    # To properly distinguish S from T, we'd need the protein sequence
                    site_id = site.site
                    if 'T' in site_id.upper() or site_id.endswith('T'):
                        site.residue_type = 'T'
                    else:
                        site.residue_type = 'S'
            else:
                # No kinase data - default to S
                site.residue_type = 'S'

        # Calculate some useful statistics for the visualization
        total_sites = len(all_sites)
        high_confidence = sum(1 for s in all_sites if s.fdr_01)
        known_sites = sum(1 for s in all_sites if s.known_positive)

        return {
            'protein': protein_info,
            'sites': all_sites,
            'statistics': {
                'total_sites': total_sites,
                'high_confidence_sites': high_confidence,
                'known_positive_sites': known_sites,
                'positions': [s.position for s in all_sites],
                'max_position': max(s.position for s in all_sites) if all_sites else 0
            }
        }

    def get_top_kinases_for_site(self, identifier: str, position: int,
                                  top_n: int = 10) -> List[Tuple[str, float]]:
        """
        Get the top predicted kinases for a specific site.

        This is useful for focused analysis on individual sites, showing
        which kinases are most likely to phosphorylate this position.

        Args:
            identifier: UniProt ID or gene symbol
            position: Position of the phosphorylation site
            top_n: Number of top kinases to return

        Returns:
            List of (kinase_name, percentile_score) tuples, sorted by score
        """
        kinase_scores = self.get_kinase_specificity(identifier, position)

        if not kinase_scores:
            return []

        # Sort kinases by percentile score (descending)
        sorted_kinases = sorted(
            kinase_scores.items(),
            key=lambda x: x[1],
            reverse=True
        )

        return sorted_kinases[:top_n]

    def get_kinase_profile_across_protein(self, identifier: str,
                                          kinase_name: str) -> List[Dict]:
        """
        Get specificity profile for a single kinase across all sites.

        This allows analysis of how a specific kinase's activity varies
        across different sites in the protein - useful for understanding
        kinase substrate relationships.

        Args:
            identifier: UniProt ID or gene symbol
            kinase_name: Name of the kinase to profile

        Returns:
            List of dicts with position and score for each site
        """
        protein_data = self.get_complete_protein_data(identifier)

        if not protein_data:
            return []

        profile = []
        for site in protein_data['sites']:
            if site.kinase_scores and kinase_name in site.kinase_scores:
                profile.append({
                    'position': site.position,
                    'site': site.site,
                    'score': site.kinase_scores[kinase_name],
                    'phospho_prob': site.predicted_prob_calibrated
                })

        return profile

    def get_database_statistics(self) -> Dict:
        """
        Get overall database statistics.

        Useful for displaying in the web interface or for validation.

        Returns:
            Dictionary with database statistics
        """
        with self.get_connection() as conn:
            cursor = conn.cursor()

            stats = {}

            # Count total sites
            cursor.execute('SELECT COUNT(*) FROM phospho_competency')
            stats['total_phospho_sites'] = cursor.fetchone()[0]

            cursor.execute('SELECT COUNT(*) FROM st_kinase_specificity')
            stats['total_st_sites'] = cursor.fetchone()[0]

            cursor.execute('SELECT COUNT(*) FROM y_kinase_specificity')
            stats['total_y_sites'] = cursor.fetchone()[0]

            # Count unique proteins
            cursor.execute('SELECT COUNT(DISTINCT uniprot) FROM phospho_competency')
            stats['unique_proteins'] = cursor.fetchone()[0]

            # Get a sample of kinase names
            cursor.execute('SELECT kinase_data FROM st_kinase_specificity LIMIT 1')
            row = cursor.fetchone()
            if row:
                kinase_data = json.loads(row['kinase_data'])
                stats['st_kinases'] = list(kinase_data.keys())

            cursor.execute('SELECT kinase_data FROM y_kinase_specificity LIMIT 1')
            row = cursor.fetchone()
            if row:
                kinase_data = json.loads(row['kinase_data'])
                stats['y_kinases'] = list(kinase_data.keys())

            return stats


# Example usage and testing
if __name__ == '__main__':
    """
    Example usage demonstrating the query interface.
    Run this to test your database queries.
    """

    # Initialize query interface
    db = KinoPlexQuery('kinoplex.db')

    # Print database statistics
    print("Database Statistics:")
    print("=" * 70)
    stats = db.get_database_statistics()
    for key, value in stats.items():
        if isinstance(value, list):
            print(f"{key}: {len(value)} kinases")
        else:
            print(f"{key}: {value:,}")

    print("\n" + "=" * 70)
    print("Example Queries:")
    print("=" * 70)

    # Example 1: Search for proteins
    print("\n1. Searching for 'DHX8'...")
    results = db.search_proteins('DHX8')
    for protein in results:
        print(f"   - {protein['gene_symbol']} ({protein['uniprot']})")

    # Example 2: Get complete protein data
    if results:
        identifier = results[0]['uniprot']
        print(f"\n2. Getting complete data for {identifier}...")
        data = db.get_complete_protein_data(identifier)

        if data:
            print(f"   - Total sites: {data['statistics']['total_sites']}")
            print(f"   - High confidence: {data['statistics']['high_confidence_sites']}")
            print(f"   - Known positive: {data['statistics']['known_positive_sites']}")

            # Example 3: Get top kinases for first site
            if data['sites']:
                first_site = data['sites'][0]
                print(f"\n3. Top kinases for position {first_site.position}:")
                top_kinases = db.get_top_kinases_for_site(identifier, first_site.position, top_n=5)
                for kinase, score in top_kinases:
                    print(f"   - {kinase}: {score:.2f}")