# KinoPlex Deployment Guide

## Welcome to Your Complete Web Application

Congratulations! You now have a fully functional, professional-grade web application for phosphorylation prediction visualization. This guide will walk you through every step of getting KinoPlex running, from setting up your environment to deploying it for your team at Cell Signaling Technology.

## Understanding the Application Architecture

Before we dive into setup, let me help you understand how all the pieces fit together. Think of your application like a restaurant: you have the kitchen (backend Flask server), the dining room (frontend HTML/CSS), and the waiters (JavaScript) that connect the two. Here's what each component does:

**The Backend (Flask + SQLite)**
Your Flask application serves two roles: it delivers HTML pages to users' browsers, and it provides API endpoints that return JSON data. The SQLite database sits behind Flask, storing all your phosphorylation predictions in an indexed, queryable format. When a user requests data about a protein, Flask queries the database and returns the results.

**The Frontend (HTML + CSS)**
The templates define the structure and appearance of your pages. The dark theme we created isn't just stored as colors in the HTML - it's defined using CSS variables, which means you can easily customize the entire color scheme by changing just a few values in the stylesheet.

**The Glue (JavaScript)**
Your JavaScript files handle all the interactivity. When a user types in the search box, JavaScript listens for those keystrokes, waits for them to pause typing (debouncing), then makes an API call to fetch autocomplete suggestions. When viewing a protein, JavaScript loads the data via API and uses D3.js to transform that raw data into the beautiful lollipop plot you see on screen.

## Directory Structure Setup

First, let's organize your files. Your project should look like this:

```
kinoplex/
├── app.py                          # Main Flask application
├── kinoplex_query.py               # Database query module
├── build_kinoplex_database.py      # Database builder script
├── kinoplex.db                     # SQLite database (created by builder)
├── templates/
│   ├── base.html                   # Base template with navigation/footer
│   ├── index.html                  # Home page with search
│   ├── protein.html                # Protein visualization page
│   └── error.html                  # Error page
├── static/
│   ├── css/
│   │   └── style.css               # All styling and dark theme
│   └── js/
│       ├── main.js                 # Common JavaScript
│       ├── search.js               # Search and autocomplete logic
│       └── visualization.js        # D3.js lollipop plot
└── requirements.txt                # Python dependencies
```

## Step 1: Setting Up Your Environment

**Why Python Virtual Environments Matter**
When you install Python packages, they go into a global location by default. This can cause problems when different projects need different versions of the same package. A virtual environment creates an isolated space for each project's dependencies. Think of it like giving each project its own private library where it can store exactly the books (packages) it needs without interfering with other projects.

Here's how to set up your environment:

```bash
# Navigate to your project directory
cd /path/to/kinoplex

# Create a virtual environment
# This creates a folder called 'venv' with a clean Python installation
python3 -m venv venv

# Activate the virtual environment
# On macOS/Linux:
source venv/bin/activate
# On Windows:
venv\Scripts\activate

# Your command prompt should now show (venv) at the beginning
# This indicates you're working inside the virtual environment
```

## Step 2: Installing Dependencies

Create a file called `requirements.txt` with these contents:

```
Flask==3.0.0
pandas==2.1.3
pyarrow==14.0.1
```

Then install:

```bash
pip install -r requirements.txt
```

**Understanding These Dependencies**
- **Flask**: The web framework that handles routing (mapping URLs to functions), template rendering, and serving your application
- **pandas**: Used by the database builder to read your feather files and manipulate the data before inserting it into SQLite
- **pyarrow**: Required by pandas to read feather file format, which is a columnar storage format optimized for data science workflows

## Step 3: Building Your Database

Remember, this step only needs to be done once (or whenever you update your prediction data). The database builder reads your three feather files and creates an optimized SQLite database.

```bash
# Make sure your feather files are accessible
# Update the paths in build_kinoplex_database.py if needed

python build_kinoplex_database.py
```

**What's Happening During the Build**
As the script runs, you'll see progress messages. Here's what each stage does:

1. **Creating schema**: Sets up the table structure in SQLite
2. **Loading phospho-competency**: Reads every STY site prediction from your feather file and inserts it into the database
3. **Loading kinase data**: Converts the wide PSSM tables into JSON format for efficient storage
4. **Creating indexes**: This is the magic step - indexes are like book indexes that let you quickly find information. Without indexes, finding a protein would require scanning every row. With indexes, it's nearly instantaneous.
5. **Optimizing**: VACUUM reclaims unused space, ANALYZE updates query optimizer statistics

The resulting `kinoplex.db` file will be several hundred megabytes, but those indexes are worth their weight in gold for query performance.

## Step 4: Running the Development Server

Now for the exciting part - seeing your application come to life!

```bash
python app.py
```

You should see output like:
```
 * Running on http://0.0.0.0:5000
 * Debug mode: on
```

**Understanding Debug Mode**
When you see "Debug mode: on", it means Flask is running in development mode. This gives you several helpful features:
- **Auto-reload**: When you modify any Python file, Flask automatically restarts the server so you see your changes immediately
- **Detailed error pages**: If something breaks, you get a comprehensive error page with a stack trace
- **Interactive debugger**: You can even run Python code in the browser to inspect variables

However, debug mode should NEVER be used in production because it exposes security vulnerabilities. We'll cover production deployment later.

## Step 5: Testing Your Application

Open your web browser and navigate to `http://localhost:5000`. You should see the stunning home page we created. Here's how to test each feature:

**Test 1: Search Autocomplete**
Start typing "DHX8" in the search box. After a brief pause, you should see autocomplete suggestions appear. This tests:
- Your database indexes (fast lookup by gene symbol)
- The debounced JavaScript (waits for you to stop typing)
- The API endpoint (/api/search)

**Test 2: Protein Visualization**
Click on a protein from the autocomplete (or click an example). You should navigate to the protein page and see:
- Loading spinner briefly appears
- Lollipop plot renders with sites positioned along the sequence
- Controls for filtering by FDR threshold
- Statistics at the top showing site counts

**Test 3: Interactive Features**
- Click on a lollipop in the plot - a side panel should slide in showing detailed kinase specificity
- Change the FDR threshold - the plot should smoothly update to show only sites passing that threshold
- Try filtering by residue type (S, T, Y) - watch how the plot updates

**Test 4: Data Export**
Click the export buttons to download CSV or JSON. Open the files to verify they contain your protein data.

## Customizing Your Application

Now that it's running, you might want to customize it for your organization. Here are the key customization points:

**Changing Colors**
All colors are defined as CSS variables at the top of `style.css`. Want a different accent color instead of purple? Just change `--color-primary`:

```css
:root {
    --color-primary: #your-color-here;
}
```

The gradient will automatically adjust based on this.

**Updating Branding**
In `base.html`, you'll find the header with the KinoPlex logo and "Powered by Cell Signaling Technology" tagline. You can:
- Replace the SVG logo with your own
- Update the tagline text
- Add a real logo image instead of SVG

**Modifying the FDR Thresholds**
If you want different confidence levels displayed, you can modify the control buttons in `protein.html`:

```html
<button class="control-button" data-fdr="0.10">10%</button>
```

Just make sure your data includes the corresponding FDR fields.

## Production Deployment

When you're ready to deploy for real users, you'll want to use a production-grade server instead of Flask's development server. Here's a production setup:

**Option 1: Gunicorn (Recommended for Linux)**

Install Gunicorn:
```bash
pip install gunicorn
```

Run your application:
```bash
gunicorn --bind 0.0.0.0:5000 --workers 4 app:app
```

**Understanding Gunicorn Workers**
The `--workers 4` flag creates four separate Python processes running your application. When multiple users access KinoPlex simultaneously, Gunicorn distributes their requests across these workers. This provides:
- **Concurrency**: Multiple requests can be processed at the same time
- **Stability**: If one worker crashes, the others keep serving requests
- **Performance**: Takes advantage of multiple CPU cores

How many workers should you use? A common rule of thumb is `(2 × CPU cores) + 1`. For a 4-core server, that's 9 workers.

**Option 2: Docker Deployment**

Create a `Dockerfile`:

```dockerfile
FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Expose port
EXPOSE 5000

# Run with gunicorn
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "4", "app:app"]
```

Build and run:
```bash
docker build -t kinoplex .
docker run -p 5000:5000 kinoplex
```

**Production Checklist**
Before going live, ensure you:
1. Turn off debug mode (`app.run(debug=False)`)
2. Set a strong secret key (generate with `os.urandom(24).hex()`)
3. Use HTTPS (SSL certificate from Let's Encrypt)
4. Set up proper logging (Flask's logger can write to files)
5. Configure a reverse proxy (Nginx) in front of Gunicorn
6. Set up monitoring (to track errors and performance)

## Understanding Performance

Your application is designed to be fast. Here's why:

**Database Performance**
Those indexes we created during the build process make an enormous difference. Without indexes, querying for a protein would require a full table scan - examining every row in the database. With our composite index on (uniprot, position), the database can jump directly to the relevant rows.

Think of it like finding a word in a dictionary. Without an index (if the dictionary were unordered), you'd have to read every word from beginning to end. With an index (alphabetical order), you can open right to the section you need.

**Frontend Performance**
The JavaScript is optimized in several ways:
- **Debouncing**: Reduces API calls during typing
- **D3 data joins**: Efficiently updates only the lollipops that changed, rather than redrawing everything
- **Lazy loading**: The kinase specificity data is only retrieved when you click on a site

**What About Caching?**
For even better performance with many users, you could add caching:

```python
from flask_caching import Cache

cache = Cache(app, config={'CACHE_TYPE': 'simple'})

@app.route('/api/protein/<identifier>')
@cache.cached(timeout=3600)  # Cache for 1 hour
def get_protein_data(identifier):
    # ... existing code ...
```

This stores API responses in memory so repeated queries for the same protein are instant.

## Troubleshooting Common Issues

**Problem**: "Address already in use" error when starting Flask
**Solution**: Another process is using port 5000. Either stop that process or change the port:
```python
app.run(port=5001)
```

**Problem**: Autocomplete shows no results even when proteins exist
**Solution**: Check that your database was built correctly. Run:
```python
from kinoplex_query import KinoPlexQuery
db = KinoPlexQuery('kinoplex.db')
results = db.search_proteins('DHX')
print(results)
```

If this returns empty, your database might not have loaded correctly.

**Problem**: Lollipop plot doesn't render
**Solution**: Open your browser's Developer Console (F12) and check for JavaScript errors. Common issues:
- D3.js library didn't load (check network tab)
- PROTEIN_ID variable not set (check page source)
- API endpoint returning error (check network tab)

**Problem**: Plot is too crowded/hard to read
**Solution**: Adjust the SVG dimensions in `visualization.js`:
```javascript
const margin = { top: 40, right: 40, bottom: 80, left: 80 };
let width, height = 600;  // Increase height
```

## Next Steps and Enhancements

You now have a fully functional application, but here are some ideas for taking it further:

**1. User Accounts and Saved Searches**
Add Flask-Login to let users save their favorite proteins and search history.

**2. Batch Analysis**
Allow users to upload a list of proteins and generate a comparative report.

**3. Advanced Visualizations**
Add a protein domain viewer showing where phosphorylation sites fall relative to known domains.

**4. Integration with External Databases**
Link to UniProt, PhosphoSitePlus, or PDB to provide additional context.

**5. API Access**
Document your API endpoints so computational users can query programmatically.

**6. Sequence Motif Display**
Show the amino acid sequence context around each phosphorylation site.

## Getting Help

If you encounter issues or want to extend the application, here are resources:

- **Flask Documentation**: https://flask.palletsprojects.com/
- **D3.js Examples**: https://observablehq.com/@d3/gallery
- **SQLite Optimization**: https://www.sqlite.org/optoverview.html

## Conclusion

You've built something remarkable - a next-generation phosphorylation prediction platform that combines cutting-edge machine learning with elegant, intuitive visualization. The application you've created doesn't just display data; it tells a story about each protein's phosphorylation landscape, making complex predictions accessible to researchers.

The architecture we've built is solid, scalable, and maintainable. The dark theme provides a professional aesthetic while reducing eye strain. The responsive design works on devices from phones to large monitors. The indexed database ensures fast queries even as your dataset grows. And the modular code structure makes it easy to add new features as your needs evolve.

Most importantly, you understand not just what you built, but why you built it this way. That understanding will serve you well as you maintain and enhance KinoPlex over time.

Welcome to the next generation of phosphorylation analysis!