# KinoPlex Database System Guide

## Overview

This guide explains the database architecture for KinoPlex and how to integrate it with your Flask application. The system is designed around a fundamental principle: **optimize for how users will query the data**, not just how it's stored.

## Design Philosophy

### Why These Design Choices?

When building a database for scientific visualization, we need to think carefully about the query patterns. In your case, users will:

1. **Always start with a protein identifier** (UniProt ID or gene symbol)
2. **Need all sites for that protein** to visualize along the sequence
3. **Want to explore kinase relationships** for specific sites

This access pattern drives three critical design decisions:

#### 1. SQLite vs PostgreSQL

For KinoPlex, SQLite is the right choice because:

- **Read-heavy workload**: Users query data but rarely modify it. SQLite excels at reads.
- **Moderate dataset size**: With likely hundreds of thousands of sites across thousands of proteins, the dataset fits comfortably in SQLite's sweet spot.
- **Deployment simplicity**: SQLite is a single file that deploys with your Flask app - no separate database server required.
- **Fast enough**: For indexed lookups on proteins, SQLite can serve results in milliseconds.

The main limitation of SQLite is concurrent writes, but since your phosphorylation predictions are computed offline and loaded in bulk, this doesn't apply to your use case.

#### 2. Indexing Strategy

The indexes we created are crucial for performance. Let me explain how they work:

**Index on `uniprot` field:**
When you query `WHERE uniprot = 'Q14562'`, the database uses a B-tree index to jump directly to that protein's data instead of scanning every row. This transforms an O(n) operation into O(log n), making queries orders of magnitude faster on large datasets.

**Index on `gene_symbol` field:**
Same principle - allows fast lookups when users search by gene name instead of UniProt ID.

**Composite index on `(uniprot, position)`:**
This is the most sophisticated index. It clusters data by protein AND position, which means:
- When you query for a protein's sites, they're already stored together on disk
- The results come back pre-sorted by position (critical for your linear visualization)
- The database can use a "covering index" strategy, pulling data directly from the index without touching the main table

Think of it like organizing books in a library: instead of randomly scattering books throughout the building, we group them by author (uniprot) and then by page number (position) on the shelf. Finding all books by an author in page order becomes trivial.

#### 3. Kinase Data as JSON

This was a deliberate choice with important tradeoffs. Let me explain the alternatives:

**Option A: Wide Table (Our Choice)**
Store kinase scores as JSON in a single field:
- ✓ Fast retrieval of all kinases for a site (one query, one row)
- ✓ Flexible schema - easy to add new kinases
- ✓ Efficient for visualization (you typically want all kinases at once)
- ✗ Can't efficiently query "show all sites where AKT1 > 80"

**Option B: Normalized Table**
Create a separate table with (site_id, kinase_name, score):
- ✓ Can query by specific kinase across all sites
- ✓ Follows database normalization principles
- ✗ Requires expensive JOINs (one per site)
- ✗ For your visualization, you'd need to JOIN hundreds of times

**Option C: True Wide Table**
Create 200+ columns, one per kinase:
- ✓ Can query individual kinases
- ✓ No JOIN needed
- ✗ Schema is rigid and hard to modify
- ✗ Many NULL values if not all kinases apply to all sites
- ✗ SQLite has a limit of 2000 columns

We chose Option A because your primary use case is "show me this protein with all its kinase data" rather than "show me all proteins targeted by AKT1". If you later need the cross-kinase queries, we can add a supplementary table without changing the core structure.

## Database Schema

### Table 1: phospho_competency

This table stores the core phosphorylation predictions for every STY residue in your dataset.

```sql
CREATE TABLE phospho_competency (
    id INTEGER PRIMARY KEY,
    uniprot TEXT NOT NULL,              -- UniProt accession (main identifier)
    gene_symbol TEXT,                    -- Human-readable gene name
    site TEXT NOT NULL,                  -- Site identifier (e.g., "Q14562_14")
    position INTEGER NOT NULL,           -- Position in protein sequence
    known_positive INTEGER,              -- Is this a known phosphorylation site?
    predicted_prob_raw REAL,             -- Raw model prediction
    predicted_prob_calibrated REAL,      -- Calibrated probability (0-1)
    predicted_calibrated_fdr_05 INTEGER, -- Pass 5% FDR threshold?
    predicted_calibrated_fdr_02 INTEGER, -- Pass 2% FDR threshold?
    predicted_calibrated_fdr_01 INTEGER  -- Pass 1% FDR threshold?
)
```

**Design rationale:**
- FDR columns are stored as integers (0/1) rather than booleans because SQLite doesn't have a native boolean type
- The `site` field provides a unique identifier that combines protein and position
- Raw and calibrated probabilities are both stored so you can show users how calibration affects predictions

### Table 2 & 3: Kinase Specificity Tables

```sql
CREATE TABLE st_kinase_specificity (
    id INTEGER PRIMARY KEY,
    uniprot TEXT NOT NULL,
    gene_symbol TEXT,
    site TEXT NOT NULL,
    position INTEGER NOT NULL,
    kinase_data TEXT NOT NULL  -- JSON: {"AKT1": 75.3, "GSK3B": 42.1, ...}
)
```

The Y kinase table has an identical structure. We keep them separate because:
1. S/T kinases and Y kinases are biologically distinct
2. Separate tables allow independent updates if you retrain models
3. Query performance is better with smaller, focused tables

## Using the Query Module

### Basic Workflow

Here's how your Flask app will interact with the database:

```python
from kinoplex_query import KinoPlexQuery

# Initialize once (perhaps in your Flask app factory)
db = KinoPlexQuery('kinoplex.db')

# In your Flask route:
@app.route('/protein/<identifier>')
def show_protein(identifier):
    # This single call gets everything you need
    data = db.get_complete_protein_data(identifier)
    
    if not data:
        return "Protein not found", 404
    
    # Data structure returned:
    # {
    #     'protein': {'uniprot': 'Q14562', 'gene_symbol': 'DHX8'},
    #     'sites': [PhosphoSite objects with all predictions],
    #     'statistics': {useful summary stats}
    # }
    
    return render_template('protein.html', data=data)
```

### Understanding the PhosphoSite Object

The query module returns data as `PhosphoSite` objects rather than dictionaries. This provides several advantages:

1. **Type safety**: Your IDE can autocomplete field names
2. **Documentation**: The dataclass structure documents what fields exist
3. **Validation**: Can add validation logic in the dataclass constructor
4. **Clean code**: `site.predicted_prob_calibrated` is clearer than `site['predicted_prob_calibrated']`

Here's what each field means:

```python
@dataclass
class PhosphoSite:
    uniprot: str                    # Protein identifier
    gene_symbol: Optional[str]      # Gene name (may be None)
    site: str                        # Unique site identifier
    position: int                    # Sequence position
    known_positive: bool             # Experimentally verified?
    predicted_prob_raw: float        # Raw model output
    predicted_prob_calibrated: float # Calibrated probability
    fdr_05: bool                     # High confidence (5% FDR)
    fdr_02: bool                     # Higher confidence (2% FDR)
    fdr_01: bool                     # Highest confidence (1% FDR)
    kinase_scores: Dict[str, float]  # Kinase specificity percentiles
```

### Example Queries for Common Tasks

#### 1. Autocomplete Search

When users type in a search box, suggest matching proteins:

```python
@app.route('/api/search')
def search():
    query = request.args.get('q', '')
    results = db.search_proteins(query)
    # Returns: [{'uniprot': 'Q14562', 'gene_symbol': 'DHX8'}, ...]
    return jsonify(results)
```

This query is fast because it uses the indexed `uniprot` and `gene_symbol` fields with LIKE operators. The LIMIT 50 prevents overwhelming users with too many results.

#### 2. Main Visualization

Get all data for plotting:

```python
@app.route('/api/protein/<identifier>')
def protein_api(identifier):
    data = db.get_complete_protein_data(identifier)
    
    if not data:
        return jsonify({'error': 'Protein not found'}), 404
    
    # Convert PhosphoSite objects to JSON-serializable dicts
    sites_json = [
        {
            'position': site.position,
            'residue': site.site.split('_')[-1][0],  # Extract S/T/Y
            'prob_calibrated': site.predicted_prob_calibrated,
            'fdr_01': site.fdr_01,
            'kinase_scores': site.kinase_scores
        }
        for site in data['sites']
    ]
    
    return jsonify({
        'protein': data['protein'],
        'sites': sites_json,
        'stats': data['statistics']
    })
```

#### 3. Kinase-Specific Analysis

Show which sites are best for a particular kinase:

```python
@app.route('/api/kinase_profile/<identifier>/<kinase>')
def kinase_profile(identifier, kinase):
    profile = db.get_kinase_profile_across_protein(identifier, kinase)
    # Returns sites sorted by kinase specificity
    return jsonify(profile)
```

## Performance Considerations

### Query Optimization Tips

1. **Always use the indexed fields in WHERE clauses**
   - Good: `WHERE uniprot = ?`
   - Bad: `WHERE SUBSTR(site, 1, 6) = ?`

2. **Batch operations when possible**
   - Getting all sites at once is faster than N individual queries
   - The `get_complete_protein_data()` function does this automatically

3. **Connection pooling for Flask**
   When integrating with Flask, use connection pooling:

   ```python
   from flask import g
   
   def get_db():
       if 'db' not in g:
           g.db = KinoPlexQuery('kinoplex.db')
       return g.db
   
   @app.teardown_appcontext
   def close_db(error):
       db = g.pop('db', None)
       # KinoPlexQuery uses context managers, so no explicit close needed
   ```

### Expected Performance

On a typical laptop with the indexes in place:

- **Protein search**: <5ms for autocomplete
- **Complete protein data retrieval**: 50-200ms depending on number of sites
- **Single site kinase lookup**: <2ms

These timings assume the database file is ~50-500 MB with 100,000-1,000,000 sites.

## Building the Database

### Step-by-Step Process

1. **Install requirements:**
   ```bash
   pip install pandas pyarrow  # pyarrow is needed for feather files
   ```

2. **Update file paths in the script:**
   Edit `build_kinoplex_database.py` and set the correct paths:
   ```python
   phospho_path = '/path/to/Total_Phosphocompetency_STY.feather'
   st_pssm_path = '/path/to/ST_PSSM_Percentiles.feather'
   y_pssm_path = '/path/to/Y_PSSM_Percentiles.feather'
   ```

3. **Run the builder:**
   ```bash
   python build_kinoplex_database.py
   ```

4. **Wait for completion:**
   The script will print progress as it:
   - Creates the schema
   - Loads phospho-competency data
   - Loads S/T kinase data
   - Loads Y kinase data
   - Creates indexes
   - Optimizes the database

5. **Verify the build:**
   The script automatically prints statistics showing counts and file size.

### Testing the Database

Run the query module's test code:

```bash
python kinoplex_query.py
```

This will:
- Show database statistics
- Run example queries
- Display sample results

If you see results printed, the database is working correctly!

## Integration with Flask

### Recommended Flask Structure

```
kinoplex/
├── app.py                      # Flask application
├── kinoplex.db                 # SQLite database
├── kinoplex_query.py           # Query module
├── templates/
│   ├── index.html              # Search page
│   └── protein.html            # Visualization page
├── static/
│   ├── js/
│   │   └── visualize.js        # D3.js or Plotly visualization
│   └── css/
│       └── style.css
└── requirements.txt
```

### Sample Flask App

Here's a minimal Flask app to get you started:

```python
from flask import Flask, render_template, jsonify, request
from kinoplex_query import KinoPlexQuery

app = Flask(__name__)
db = KinoPlexQuery('kinoplex.db')

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/protein/<identifier>')
def protein_page(identifier):
    data = db.get_complete_protein_data(identifier)
    if not data:
        return "Protein not found", 404
    return render_template('protein.html', 
                          protein=data['protein'],
                          stats=data['statistics'])

@app.route('/api/protein/<identifier>')
def protein_api(identifier):
    data = db.get_complete_protein_data(identifier)
    if not data:
        return jsonify({'error': 'Not found'}), 404
    
    # Serialize for JSON
    return jsonify({
        'protein': data['protein'],
        'sites': [
            {
                'position': s.position,
                'prob': s.predicted_prob_calibrated,
                'known': s.known_positive,
                'fdr_01': s.fdr_01,
                'kinases': s.kinase_scores
            }
            for s in data['sites']
        ],
        'stats': data['statistics']
    })

@app.route('/api/search')
def search_api():
    query = request.args.get('q', '')
    if len(query) < 2:
        return jsonify([])
    results = db.search_proteins(query)
    return jsonify(results)

if __name__ == '__main__':
    app.run(debug=True)
```

## Next Steps

After building the database, you'll want to:

1. **Create the visualization frontend** using D3.js or Plotly to show:
   - Linear plot of phosphorylation sites along the protein sequence
   - Heatmap of kinase specificity
   - Interactive tooltips with detailed information

2. **Add advanced features**:
   - Export data as CSV/Excel
   - Compare multiple proteins
   - Filter by confidence thresholds
   - Highlight known vs predicted sites

3. **Deploy the application**:
   - Use Gunicorn or uWSGI for production
   - Consider adding Redis caching for frequently accessed proteins
   - Implement proper error handling and logging

## Troubleshooting

### Common Issues

**"Database is locked" error:**
- SQLite doesn't handle concurrent writes well
- Solution: Ensure only one process writes at a time, or switch to PostgreSQL if needed

**Slow queries:**
- Check that indexes exist: `PRAGMA index_list('phospho_competency');`
- Use `EXPLAIN QUERY PLAN` to verify index usage
- Consider VACUUM if the database has been heavily modified

**Memory issues during build:**
- Process files in chunks if they're very large
- Increase available RAM or use a machine with more memory
- Consider breaking the build into multiple smaller operations

## Summary

This database system provides KinoPlex with:
- **Fast protein lookups** via strategic indexing
- **Efficient data retrieval** optimized for visualization workflows
- **Flexible kinase analysis** through JSON storage
- **Clean Python interface** via the query module
- **Easy deployment** as a single SQLite file

The design prioritizes your specific use case: users querying proteins to visualize their phosphorylation landscape. Every technical choice - from the indexing strategy to the JSON storage to the query functions - stems from understanding this fundamental workflow.