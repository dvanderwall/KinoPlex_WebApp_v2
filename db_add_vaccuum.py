import sqlite3

# Connect to your database
conn = sqlite3.connect('kinoplex.db')

print("Running VACUUM optimization...")
print("This will take a few minutes and requires free disk space equal to your database size...")

try:
    # VACUUM rebuilds the database file to reclaim space and optimize layout
    conn.execute("VACUUM")
    print("✓ VACUUM completed successfully")

    # ANALYZE updates statistics that the query optimizer uses
    conn.execute("ANALYZE")
    print("✓ ANALYZE completed successfully")

    print("\nDatabase optimization complete!")

except sqlite3.OperationalError as e:
    print(f"✗ Optimization failed: {e}")
    print("Don't worry - your database is still functional without this optimization")

finally:
    conn.close()