"""
Diagnostic script to check for tyrosine sites in the database
This helps us understand why tyrosines might not be showing in the visualization
"""

from kinoplex_query import KinoPlexQuery

def diagnose_tyrosine_sites(protein_id='P04637'):
    """Check for tyrosine sites in a specific protein"""

    print("="*70)
    print("Tyrosine Sites Diagnostic")
    print("="*70)

    db = KinoPlexQuery('kinoplex.db')

    print(f"\nChecking protein: {protein_id}")
    print("-"*70)

    # Get all sites
    data = db.get_complete_protein_data(protein_id)

    if not data:
        print(f"✗ Protein {protein_id} not found")
        return

    sites = data['sites']
    print(f"\nTotal sites found: {len(sites)}")

    # Extract residue from site identifier, just like Flask does
    # Site identifiers should be like "P04637_S15" or "P04637_Y220"
    def get_residue(site):
        """Extract residue letter from site identifier"""
        if '_' in site.site:
            # Split on underscore and take last character of first part
            return site.site.split('_')[0][-1]
        else:
            # Fallback: assume S if format is unexpected
            return 'S'

    # Count by residue type
    serine_sites = [s for s in sites if get_residue(s) == 'S']
    threonine_sites = [s for s in sites if get_residue(s) == 'T']
    tyrosine_sites = [s for s in sites if get_residue(s) == 'Y']

    print(f"\nBreakdown by residue type:")
    print(f"  Serine (S):    {len(serine_sites):3d} sites")
    print(f"  Threonine (T): {len(threonine_sites):3d} sites")
    print(f"  Tyrosine (Y):  {len(tyrosine_sites):3d} sites")

    if len(tyrosine_sites) == 0:
        print(f"\n✗ No tyrosine sites found for {protein_id}!")
        print("\nThis could mean several things. First, this specific protein might genuinely have no tyrosine phosphorylation sites - many proteins are only regulated by serine and threonine phosphorylation. Second, tyrosine sites might exist in the database but aren't being retrieved correctly by our query. Third, the site identifier format might not match what we expect, causing us to misidentify tyrosines.")

        # Check a few site identifiers to see the format
        print("\nLet me show you how we're identifying residues from site identifiers:")
        for i, site in enumerate(sites[:5], 1):
            residue = get_residue(site)
            print(f"  {i}. Site ID: {site.site:20s} -> detected as '{residue}'")

        print("\nI'm extracting the residue by splitting on underscore and taking the last character")
        print("before the underscore. For example, 'P04637_S15' becomes 'S', 'P04637_Y220' becomes 'Y'.")
        print("If there's no underscore, I default to 'S' which might be wrong.")

        # Check if any sites lack underscore
        no_underscore = [s for s in sites if '_' not in s.site]
        if no_underscore:
            print(f"\n⚠ Found {len(no_underscore)} sites without underscore in identifier!")
            print("These might be tyrosines that we're misidentifying as serines.")
            for site in no_underscore[:3]:
                print(f"  Example: {site.site}")
    else:
        print(f"\n✓ Found {len(tyrosine_sites)} tyrosine sites")

        # Show details of first few tyrosines
        print("\nHere are the details of the first few tyrosine sites:")
        for i, site in enumerate(tyrosine_sites[:5], 1):
            residue = get_residue(site)
            print(f"\n  Site {i}: Position {site.position}")
            print(f"    Site identifier: {site.site}")
            print(f"    Residue detected: {residue}")
            print(f"    Probability: {site.predicted_prob_calibrated:.3f}")
            print(f"    Passes FDR 5%: {site.fdr_05}")
            print(f"    Known site: {site.known_positive}")

            # Check if it has kinase data
            if site.kinase_scores:
                print(f"    Kinase data: Yes, {len(site.kinase_scores)} kinases")
            else:
                print(f"    ✗ No kinase data (this is a problem!)")

    # Check the database directly for Y sites
    print("\n" + "="*70)
    print("Checking database directly for tyrosine sites:")
    print("="*70)

    import sqlite3
    conn = sqlite3.connect('kinoplex.db')
    cursor = conn.cursor()

    # Count Y sites in the database
    cursor.execute("""
        SELECT COUNT(*) FROM phospho_competency 
        WHERE uniprot = ? AND site LIKE '%Y%'
    """, (protein_id,))
    y_count = cursor.fetchone()[0]

    print(f"\nSites with 'Y' in site identifier: {y_count}")

    # Show a few examples
    cursor.execute("""
        SELECT site, position FROM phospho_competency 
        WHERE uniprot = ? AND site LIKE '%Y%'
        LIMIT 5
    """, (protein_id,))

    y_examples = cursor.fetchall()
    if y_examples:
        print("\nExample Y sites from database:")
        for site, pos in y_examples:
            print(f"  {site} at position {pos}")

    # Check Y kinase table
    print("\n" + "-"*70)
    print("Checking Y kinase specificity table:")
    cursor.execute("""
        SELECT COUNT(*) FROM y_kinase_specificity 
        WHERE uniprot = ?
    """, (protein_id,))
    y_kinase_count = cursor.fetchone()[0]

    print(f"Y sites with kinase data: {y_kinase_count}")

    if y_kinase_count > 0:
        cursor.execute("""
            SELECT position FROM y_kinase_specificity 
            WHERE uniprot = ?
            LIMIT 5
        """, (protein_id,))
        positions = [row[0] for row in cursor.fetchall()]
        print(f"Example positions: {positions}")

    conn.close()

    print("\n" + "="*70)
    print("Diagnosis complete")
    print("="*70)

if __name__ == '__main__':
    # Test with P04637 (TP53) which should have some tyrosines
    diagnose_tyrosine_sites('P04637')

    print("\n\nTrying another protein that likely has tyrosines...")
    # EGFR is known to have many tyrosine phosphorylation sites
    diagnose_tyrosine_sites('P00533')  # EGFR