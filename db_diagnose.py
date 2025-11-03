"""
Database Inspection Script
Directly examines the SQLite database to show column types and actual stored data
"""

import sqlite3

def inspect_database(db_path='kinoplex.db'):
    """
    Inspect the database structure and show what's actually stored.
    This helps us understand if the data is stored correctly or corrupted.
    """

    print("="*70)
    print("KinoPlex Database Inspection")
    print("="*70)

    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()

        # Check if database file exists and has tables
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = cursor.fetchall()

        print(f"\nTables in database:")
        for table in tables:
            print(f"  - {table[0]}")

        if not tables:
            print("\n✗ Database is empty! You need to run build_kinoplex_database.py")
            return

        print("\n" + "="*70)
        print("Inspecting phospho_competency table")
        print("="*70)

        # Get schema information
        cursor.execute("PRAGMA table_info(phospho_competency)")
        columns = cursor.fetchall()

        print("\nColumn definitions:")
        for col in columns:
            col_id, name, type_name, not_null, default, pk = col
            print(f"  {name:30s} {type_name:15s} {'PRIMARY KEY' if pk else ''}")

        # Check what the position column type actually is
        position_col = [c for c in columns if c[1] == 'position']
        if position_col:
            print(f"\n✓ Position column found: type = {position_col[0][2]}")
        else:
            print("\n✗ Position column not found!")

        # Get a sample row and examine it
        print("\n" + "-"*70)
        print("Sample data (first row):")
        print("-"*70)

        cursor.execute("""
            SELECT uniprot, gene_symbol, site, position, predicted_prob_calibrated
            FROM phospho_competency
            LIMIT 1
        """)

        row = cursor.fetchone()
        if row:
            uniprot, gene_symbol, site, position, prob = row

            print(f"\nUniprot: {uniprot}")
            print(f"  Type: {type(uniprot).__name__}")
            print(f"  Value: {uniprot!r}")

            print(f"\nGene Symbol: {gene_symbol}")
            print(f"  Type: {type(gene_symbol).__name__}")
            print(f"  Value: {gene_symbol!r}")

            print(f"\nSite: {site}")
            print(f"  Type: {type(site).__name__}")
            print(f"  Value: {site!r}")

            print(f"\nPosition: {position}")
            print(f"  Type: {type(position).__name__}")
            print(f"  Value: {position!r}")
            if isinstance(position, bytes):
                print(f"  ✗ PROBLEM: Position is stored as bytes!")
                print(f"  Hex: {position.hex()}")
            elif isinstance(position, int):
                print(f"  ✓ GOOD: Position is a proper integer")

            print(f"\nProbability: {prob}")
            print(f"  Type: {type(prob).__name__}")
        else:
            print("No data in table!")

        # Check a specific protein to see multiple positions
        print("\n" + "="*70)
        print("Checking positions for protein P04637 (TP53):")
        print("="*70)

        cursor.execute("""
            SELECT position FROM phospho_competency
            WHERE uniprot = 'P04637'
            ORDER BY position
            LIMIT 5
        """)

        positions = cursor.fetchall()
        if positions:
            print(f"\nFirst 5 positions for P04637:")
            for i, (pos,) in enumerate(positions, 1):
                print(f"  {i}. Type: {type(pos).__name__:10s} Value: {pos!r}")
                if isinstance(pos, bytes):
                    print(f"     ✗ Still bytes! Hex: {pos.hex()}")
        else:
            print("\nNo data found for P04637")

        # Summary
        print("\n" + "="*70)
        print("Diagnosis:")
        print("="*70)

        if position_col and position_col[0][2] == 'INTEGER':
            print("✓ Database schema shows position as INTEGER type")
        else:
            print(f"✗ Database schema shows position as {position_col[0][2] if position_col else 'UNKNOWN'}")

        if row and isinstance(row[3], int):
            print("✓ Position values are stored as proper Python integers")
            print("\n✓ DATABASE IS GOOD! The rebuild worked correctly.")
            print("  The query code should work with this database.")
        elif row and isinstance(row[3], bytes):
            print("✗ Position values are stored as bytes (corrupted)")
            print("\n✗ DATABASE IS CORRUPTED!")
            print("  You need to:")
            print("  1. Delete kinoplex.db")
            print("  2. Run: python build_kinoplex_database.py")
            print("  3. Wait for it to complete (~10 minutes)")
        else:
            print(f"⚠ Position values have unexpected type: {type(row[3]).__name__ if row else 'unknown'}")

        conn.close()

    except sqlite3.OperationalError as e:
        print(f"\n✗ Database error: {e}")
        print("\nThis might mean:")
        print("  - The database file doesn't exist yet")
        print("  - The database file is corrupted")
        print("  - You need to run: python build_kinoplex_database.py")
    except Exception as e:
        print(f"\n✗ Unexpected error: {e}")
        import traceback
        traceback.print_exc()

    print("\n" + "="*70)

if __name__ == '__main__':
    inspect_database()