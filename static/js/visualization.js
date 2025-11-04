/**
 * KinoPlex Integrated Visualization
 *
 * This creates a unified visualization panel with three coordinated layers:
 * 1. Top: Lollipop plot showing phosphorylation probabilities
 * 2. Middle: X-axis with position labels
 * 3. Bottom: Scrollable sequence strip with amino acid letters
 *
 * All three layers are contained within the same visualization panel, creating
 * a seamless integrated experience. When users click on sequence letters, the
 * corresponding lollipop highlights and the kinase details panel opens.
 */

(function() {
    'use strict';

    if (typeof PROTEIN_ID === 'undefined') {
        console.log('Not on protein page, skipping visualization initialization');
        return;
    }

    // Global state management
    let proteinData = null;
    let proteinSequence = null;
    let currentFDRThreshold = 0.05;
    let currentResidueFilter = 'all';
    let showKnownOnly = false;
    let highlightedSiteId = null;  // Track which site is currently highlighted

    // Zoom state for focusing on specific regions
    let viewportStart = null;
    let viewportEnd = null;

    // D3 visualization objects
    let svg, plotGroup, xScale, yScale, tooltip;

    // Dimensions - the plot maintains a fixed width for stability
    const margin = { top: 40, right: 40, bottom: 180, left: 80 }; // Extra space for sequence strip
    let width, height;

    /**
     * Initialize the entire visualization system
     *
     * This is the entry point that kicks off everything. We set up all the
     * interactive controls, calculate the dimensions of our drawing area,
     * and then fetch the data we need from the server.
     */
    function init() {
        console.log('Initializing integrated visualization for protein:', PROTEIN_ID);

        setupControls();
        calculateDimensions();
        loadProteinData();

        // Respond to window resizing by recalculating and redrawing
        window.addEventListener('resize', debounce(handleResize, 250));
    }

    /**
     * Set up event listeners for all interactive controls
     *
     * This connects all the buttons, checkboxes, and other UI elements to their
     * corresponding functions. When someone clicks an FDR threshold button, for
     * example, we update our state and redraw the visualization.
     */
    function setupControls() {
        // FDR threshold buttons - these control the stringency of our predictions
        document.querySelectorAll('[data-fdr]').forEach(button => {
            button.addEventListener('click', function() {
                // Update visual state of buttons
                document.querySelectorAll('[data-fdr]').forEach(b => b.classList.remove('active'));
                this.classList.add('active');

                // Store the new threshold and update the visualization
                currentFDRThreshold = parseFloat(this.getAttribute('data-fdr'));
                updateVisualization();
            });
        });

        // Residue type filters - show only S, T, Y, or all residues
        document.querySelectorAll('[data-residue]').forEach(button => {
            button.addEventListener('click', function() {
                document.querySelectorAll('[data-residue]').forEach(b => b.classList.remove('active'));
                this.classList.add('active');
                currentResidueFilter = this.getAttribute('data-residue');
                updateVisualization();
            });
        });

        // Known sites only checkbox - filter to show only experimentally validated sites
        const knownOnlyCheckbox = document.getElementById('showKnownOnly');
        if (knownOnlyCheckbox) {
            knownOnlyCheckbox.addEventListener('change', function() {
                showKnownOnly = this.checked;
                updateVisualization();
            });
        }

        // Panel and export controls
        document.getElementById('closePanelButton')?.addEventListener('click', hideSiteDetailsPanel);
        document.getElementById('exportCSV')?.addEventListener('click', exportAsCSV);
        document.getElementById('exportJSON')?.addEventListener('click', exportAsJSON);

        // Zoom controls for focusing on specific regions
        document.getElementById('zoomReset')?.addEventListener('click', resetZoom);
        document.getElementById('zoomToSelection')?.addEventListener('click', enableSelectionMode);
    }

    /**
     * Calculate dimensions based on the container size
     *
     * We measure how much space we have available and calculate the inner
     * dimensions of our plot. The margins reserve space for axes and labels.
     */
    function calculateDimensions() {
        const container = document.getElementById('lollipopPlot');
        if (!container) return;

        const containerWidth = container.clientWidth;
        width = containerWidth - margin.left - margin.right;
        height = 400 - margin.top - margin.bottom; // Fixed height for the lollipop portion
    }

    /**
     * Load protein data from the server
     *
     * This is an asynchronous operation that fetches both the phosphorylation
     * site predictions and the amino acid sequence. Once we have both pieces
     * of data, we can render the complete visualization.
     */
    async function loadProteinData() {
        try {
            // Fetch the phosphorylation predictions
            const response = await fetch(`/api/protein/${PROTEIN_ID}`);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            proteinData = data;
            console.log(`Loaded ${data.sites.length} sites for protein ${PROTEIN_ID}`);

            // Fetch the amino acid sequence
            await loadProteinSequence();

            // Now that we have all the data, create the visualization
            createVisualization();

            // Set up the kinase dropdown for profile viewing
            populateKinaseDropdown();

        } catch (error) {
            console.error('Failed to load protein data:', error);
            showError('Failed to load protein data. Please try again.');
        }
    }

    /**
     * Load the protein sequence from UniProt via our backend
     *
     * The amino acid sequence tells us what letters (A, C, D, E, etc.) appear
     * at each position in the protein. We need this to display the sequence
     * strip below the plot. If the API endpoint isn't available yet, we generate
     * a placeholder sequence so development can continue.
     */
    async function loadProteinSequence() {
        try {
            const response = await fetch(`/api/protein/${PROTEIN_ID}/sequence`);

            if (response.ok) {
                const data = await response.json();
                proteinSequence = data.sequence;
                console.log(`Loaded sequence of length ${data.length}`);
            } else {
                // Fall back to placeholder if the endpoint doesn't exist
                console.warn('Sequence endpoint not available, using placeholder');
                const maxPosition = Math.max(...proteinData.sites.map(s => s.position));
                proteinSequence = generatePlaceholderSequence(maxPosition);
            }

        } catch (error) {
            console.warn('Failed to fetch sequence, using placeholder:', error);
            const maxPosition = Math.max(...proteinData.sites.map(s => s.position));
            proteinSequence = generatePlaceholderSequence(maxPosition);
        }
    }

    /**
     * Generate a random amino acid sequence for development
     *
     * This creates a believable placeholder when the real sequence isn't
     * available. Each position gets a random amino acid drawn from the
     * standard twenty amino acids.
     */
    function generatePlaceholderSequence(length) {
        const amino_acids = 'ACDEFGHIKLMNPQRSTVWY';
        let sequence = '';
        for (let i = 0; i < length; i++) {
            sequence += amino_acids[Math.floor(Math.random() * amino_acids.length)];
        }
        return sequence;
    }

    /**
     * Create the main visualization with integrated sequence strip
     *
     * This is where the magic happens. We build three coordinated layers:
     * the lollipop plot, the x-axis, and the sequence strip. All three
     * exist within the same SVG container but the sequence strip has
     * independent scrolling behavior.
     */
    function createVisualization() {
        if (!proteinData || !proteinData.sites.length) {
            showError('No phosphorylation sites found for this protein');
            return;
        }

        const container = document.getElementById('lollipopPlot');
        container.innerHTML = '';

        // Add the protein name to the title
        const proteinName = proteinData.protein.gene_symbol || proteinData.protein.uniprot || PROTEIN_ID;

        // Create a title element before the SVG
        const titleDiv = document.createElement('div');
        titleDiv.style.cssText = 'text-align: center; margin-bottom: 20px;';
        titleDiv.innerHTML = `
            <h2 style="font-size: 24px; font-weight: 600; color: #F9FAFB;">
                ${proteinName} Phosphorylation Landscape
            </h2>
        `;
        container.appendChild(titleDiv);
        // Determine the viewing window based on zoom state
        const maxPosition = d3.max(proteinData.sites, d => d.position);
        const xDomainStart = viewportStart !== null ? viewportStart : 0;
        const xDomainEnd = viewportEnd !== null ? viewportEnd : maxPosition + 10;

        // Create the main SVG canvas
        svg = d3.select('#lollipopPlot')
            .append('svg')
            .attr('width', width + margin.left + margin.right)
            .attr('height', height + margin.top + margin.bottom + 120) // Extra height for sequence
            .style('display', 'block');

        // Create the plotting group where lollipops will be drawn
        plotGroup = svg.append('g')
            .attr('transform', `translate(${margin.left},${margin.top})`);

        // Set up coordinate scales
        // These mathematical functions map data values to pixel positions
        xScale = d3.scaleLinear()
            .domain([xDomainStart, xDomainEnd])
            .range([0, width]);

        yScale = d3.scaleLinear()
            .domain([0, 1])
            .range([height, 0]);

        // Build the axes, lollipops, and sequence strip
        addAxes();
        drawLollipops();
        addSequenceStrip();
        createTooltip();
        updateZoomStatus();

        // Enable brush selection if we're in zoom mode
        if (isSelectionMode) {
            enableBrush();
        }
    }

    /**
     * Add X and Y axes with labels
     *
     * The axes provide the reference frame that lets users interpret the data.
     * The Y-axis shows probability values from zero to one, while the X-axis
     * shows position numbers along the protein sequence.
     */
    function addAxes() {
        // X-axis configuration
        const xAxis = d3.axisBottom(xScale)
            .ticks(10)
            .tickFormat(d => d.toFixed(0));

        plotGroup.append('g')
            .attr('class', 'x-axis')
            .attr('transform', `translate(0,${height})`)
            .call(xAxis)
            .selectAll('text')
            .style('fill', '#9CA3AF')
            .style('font-size', '12px');

        // Style the axis lines
        plotGroup.select('.x-axis path').style('stroke', '#4B5563');
        plotGroup.selectAll('.x-axis .tick line').style('stroke', '#4B5563');

        // Y-axis configuration
        const yAxis = d3.axisLeft(yScale)
            .ticks(5)
            .tickFormat(d => d.toFixed(1));

        plotGroup.append('g')
            .attr('class', 'y-axis')
            .call(yAxis)
            .selectAll('text')
            .style('fill', '#9CA3AF')
            .style('font-size', '12px');

        plotGroup.select('.y-axis path').style('stroke', '#4B5563');
        plotGroup.selectAll('.y-axis .tick line').style('stroke', '#4B5563');

        // Axis labels for clarity
        plotGroup.append('text')
            .attr('class', 'axis-label')
            .attr('text-anchor', 'middle')
            .attr('x', width / 2)
            .attr('y', height + 40)
            .style('fill', '#D1D5DB')
            .style('font-size', '14px')
            .style('font-weight', '500')
            .text('Position in Protein Sequence');

        plotGroup.append('text')
            .attr('class', 'axis-label')
            .attr('text-anchor', 'middle')
            .attr('transform', 'rotate(-90)')
            .attr('x', -height / 2)
            .attr('y', -60)
            .style('fill', '#D1D5DB')
            .style('font-size', '14px')
            .style('font-weight', '500')
            .text('Phosphorylation Probability');
    }

    /**
     * Draw lollipops representing each phosphorylation site
     *
     * Each lollipop is a visual metaphor: a stem rises from the baseline to
     * a circle whose height represents the predicted probability. The color
     * indicates whether the site passes our confidence threshold, and a gold
     * border marks experimentally validated sites.
     */
    function drawLollipops() {
        const filteredSites = getFilteredSites();

        // Only show sites within the current viewing window
        const visibleSites = filteredSites.filter(site => {
            if (viewportStart === null) return true;
            return site.position >= viewportStart && site.position <= viewportEnd;
        });

        // D3's join pattern elegantly handles enter, update, and exit
        const lollipops = plotGroup.selectAll('.lollipop')
            .data(visibleSites, d => d.site_id)
            .join(
                enter => {
                    const g = enter.append('g')
                        .attr('class', 'lollipop')
                        .attr('data-site-id', d => d.site_id)
                        .style('cursor', 'pointer')
                        .on('click', (event, d) => handleSiteClick(event, d))
                        .on('mouseenter', showTooltip)
                        .on('mouseleave', hideTooltip);

                    // Draw the vertical stem
                    g.append('line')
                        .attr('class', 'lollipop-stem')
                        .attr('x1', d => xScale(d.position))
                        .attr('x2', d => xScale(d.position))
                        .attr('y1', height)
                        .attr('y2', height)
                        .style('stroke', d => getSiteColor(d))
                        .style('stroke-width', 2)
                        .style('opacity', 0.7);

                    // Draw the circular head
                    g.append('circle')
                        .attr('class', 'lollipop-head')
                        .attr('cx', d => xScale(d.position))
                        .attr('cy', height)
                        .attr('r', 0)
                        .style('fill', d => getSiteColor(d))
                        .style('stroke', d => d.known_positive ? '#EAB308' : 'none')
                        .style('stroke-width', d => d.known_positive ? 3 : 0);

                    // Animate the lollipops growing into view
                    g.select('.lollipop-stem')
                        .transition()
                        .duration(500)
                        .attr('y2', d => yScale(d.probability_calibrated));

                    g.select('.lollipop-head')
                        .transition()
                        .duration(500)
                        .attr('cy', d => yScale(d.probability_calibrated))
                        .attr('r', d => d.known_positive ? 7 : 5);

                    return g;
                },
                update => {
                    // Update existing lollipops when data or filters change
                    update.select('.lollipop-stem')
                        .transition()
                        .duration(300)
                        .attr('x1', d => xScale(d.position))
                        .attr('x2', d => xScale(d.position))
                        .attr('y2', d => yScale(d.probability_calibrated))
                        .style('stroke', d => getSiteColor(d));

                    update.select('.lollipop-head')
                        .transition()
                        .duration(300)
                        .attr('cx', d => xScale(d.position))
                        .attr('cy', d => yScale(d.probability_calibrated))
                        .attr('r', d => d.known_positive ? 7 : 5)
                        .style('fill', d => getSiteColor(d))
                        .style('stroke', d => d.known_positive ? '#EAB308' : 'none')
                        .style('stroke-width', d => d.known_positive ? 3 : 0);

                    return update;
                },
                exit => {
                    // Animate lollipops disappearing when filtered out
                    exit.select('.lollipop-stem')
                        .transition()
                        .duration(300)
                        .attr('y2', height)
                        .style('opacity', 0);

                    exit.select('.lollipop-head')
                        .transition()
                        .duration(300)
                        .attr('cy', height)
                        .attr('r', 0);

                    exit.transition()
                        .duration(300)
                        .style('opacity', 0)
                        .remove();
                }
            );
    }

    /**
     * Add the integrated sequence strip below the x-axis
     *
     * This creates a horizontally scrollable strip showing amino acid letters
     * at a comfortable reading size. Even though it lives within the same
     * SVG container as the plot, it has independent scrolling behavior through
     * a clever use of a foreign object containing an HTML div.
     */
    function addSequenceStrip() {
        if (!proteinSequence) {
            console.log('No sequence available for strip');
            return;
        }

        // Create a foreign object that lets us embed HTML in SVG
        // This is the bridge between D3's SVG world and HTML's flexibility
        const foreignObject = svg.append('foreignObject')
            .attr('x', margin.left)
            .attr('y', height + margin.top + 60)
            .attr('width', width)
            .attr('height', 100);

        // Create the scrollable container
        const scrollContainer = foreignObject.append('xhtml:div')
            .style('width', '100%')
            .style('height', '100%')
            .style('overflow-x', 'auto')
            .style('overflow-y', 'hidden')
            .style('background-color', '#1A202C')
            .style('border', '1px solid #4B5563')
            .style('border-radius', '8px')
            .style('padding', '12px');

        // Create the wide inner container that holds all amino acids
        const sequenceContainer = scrollContainer.append('xhtml:div')
            .style('display', 'inline-block')
            .style('white-space', 'nowrap')
            .style('font-family', "'Courier New', monospace")
            .style('font-size', '16px')
            .style('line-height', '1.8')
            .style('letter-spacing', '3px');

        // Create a span for each amino acid in the sequence
        for (let i = 0; i < proteinSequence.length; i++) {
            const position = i + 1;
            const aminoAcid = proteinSequence[i];
            const siteAtPosition = proteinData.sites.find(s => s.position === position);

            const span = sequenceContainer.append('xhtml:span')
                .style('display', 'inline-block')
                .style('padding', '3px 6px')
                .style('margin', '0 1px')
                .style('border-radius', '3px')
                .style('cursor', siteAtPosition ? 'pointer' : 'default')
                .style('transition', 'all 0.2s')
                .text(aminoAcid);

            // Style based on whether this position has a predicted site
            if (siteAtPosition) {
                const isPhosphocompetent = getSitePhosphocompetency(siteAtPosition);

                // Apply visual encoding
                span.style('background-color', isPhosphocompetent ? 'rgba(16, 185, 129, 0.25)' : 'rgba(107, 114, 128, 0.3)')
                    .style('color', isPhosphocompetent ? '#10B981' : '#9CA3AF')
                    .style('font-weight', isPhosphocompetent ? '700' : '600')
                    .style('border', isPhosphocompetent ? '2px solid #10B981' : '1px solid #6B7280');

                // Add gold border for known sites
                if (siteAtPosition.known_positive) {
                    span.style('border', '2px solid #EAB308')
                        .style('box-shadow', '0 0 8px rgba(234, 179, 8, 0.4)');
                }

                // Set up the coordinated click interaction
                span.attr('data-position', position)
                    .attr('data-site-id', siteAtPosition.site_id)
                    .on('click', function() {
                        handleSequenceClick(siteAtPosition);
                    })
                    .on('mouseenter', function() {
                        // Subtle hover effect
                        d3.select(this)
                            .style('transform', 'scale(1.2)')
                            .style('z-index', '10');
                    })
                    .on('mouseleave', function() {
                        d3.select(this)
                            .style('transform', 'scale(1)')
                            .style('z-index', 'auto');
                    });
            } else {
                // Regular amino acid styling
                span.style('background-color', '#2D3748')
                    .style('color', '#6B7280')
                    .style('font-weight', '400');
            }

            // Add position markers every ten amino acids
            if (position % 10 === 0) {
                sequenceContainer.append('xhtml:span')
                    .style('margin', '0 8px')
                    .style('padding', '2px 6px')
                    .style('font-size', '10px')
                    .style('color', '#8B5CF6')
                    .style('background-color', '#2D3748')
                    .style('border-radius', '3px')
                    .style('vertical-align', 'super')
                    .text(position);
            }
        }

        // Add helper text
        svg.append('text')
            .attr('x', margin.left)
            .attr('y', height + margin.top + 50)
            .style('fill', '#9CA3AF')
            .style('font-size', '11px')
            .style('font-style', 'italic')
            .text('← Scroll horizontally to explore the sequence →');
    }

    /**
     * Handle clicks on amino acid letters in the sequence strip
     *
     * This is where the magic of coordination happens. When someone clicks
     * a sequence letter, we create a ripple effect across the interface:
     * highlighting the lollipop and opening the details panel.
     */
    function handleSequenceClick(siteData) {
        // First, highlight the corresponding lollipop in the plot above
        highlightSite(siteData.site_id);

        // Second, open the details panel with kinase information
        showSiteDetails(null, siteData);

        // Visual feedback: briefly flash the clicked amino acid
        const clickedSpan = d3.select(`[data-site-id="${siteData.site_id}"]`);
        if (clickedSpan.node()) {
            clickedSpan
                .transition()
                .duration(200)
                .style('background-color', '#8B5CF6')
                .transition()
                .duration(200)
                .style('background-color', getSitePhosphocompetency(siteData) ? 'rgba(16, 185, 129, 0.25)' : 'rgba(107, 114, 128, 0.3)');
        }
    }

    /**
     * Handle clicks on lollipops in the plot
     *
     * This creates the same coordinated response as clicking the sequence,
     * maintaining consistency across different interaction points.
     */
    function handleSiteClick(event, siteData) {
        highlightSite(siteData.site_id);
        showSiteDetails(event, siteData);
    }

    /**
     * Visually highlight a specific site in the plot
     *
     * This makes the selected lollipop stand out by making it larger and
     * adding a pulsing glow effect. This visual feedback helps users track
     * which site they're examining across the sequence and kinase panels.
     */
    function highlightSite(siteId) {
        // Clear any previous highlights
        plotGroup.selectAll('.lollipop').classed('highlighted', false);
        plotGroup.selectAll('.lollipop-head')
            .transition()
            .duration(200)
            .attr('r', d => d.known_positive ? 7 : 5)
            .style('filter', 'none');

        // Apply new highlight
        highlightedSiteId = siteId;
        const lollipop = plotGroup.select(`[data-site-id="${siteId}"]`);

        if (lollipop.node()) {
            lollipop.classed('highlighted', true);
            lollipop.select('.lollipop-head')
                .transition()
                .duration(300)
                .attr('r', 10)
                .style('filter', 'drop-shadow(0 0 8px rgba(139, 92, 246, 0.8))');
        }
    }

    /**
     * Check if a site passes the current phosphocompetency threshold
     */
    function getSitePhosphocompetency(site) {
        if (currentFDRThreshold === 0.05) return site.fdr_05;
        if (currentFDRThreshold === 0.02) return site.fdr_02;
        if (currentFDRThreshold === 0.01) return site.fdr_01;
        return false;
    }

    // Zoom functionality
    let isSelectionMode = false;

    function enableSelectionMode() {
        isSelectionMode = true;
        const button = document.getElementById('zoomToSelection');
        if (button) {
            button.textContent = 'Click and drag on plot to zoom';
            button.classList.add('active');
        }
        plotGroup.style('cursor', 'crosshair');
        enableBrush();
    }

    function enableBrush() {
        const brush = d3.brushX()
            .extent([[0, 0], [width, height]])
            .on('end', brushEnded);
        plotGroup.append('g').attr('class', 'brush').call(brush);
    }

    function brushEnded(event) {
        if (!event.selection) return;
        const [x0, x1] = event.selection;
        viewportStart = Math.floor(xScale.invert(x0));
        viewportEnd = Math.ceil(xScale.invert(x1));
        plotGroup.select('.brush').remove();
        isSelectionMode = false;
        const button = document.getElementById('zoomToSelection');
        if (button) {
            button.textContent = 'Zoom to Region';
            button.classList.remove('active');
        }
        rebuildVisualization();
    }

    function resetZoom() {
        viewportStart = null;
        viewportEnd = null;
        isSelectionMode = false;
        const button = document.getElementById('zoomToSelection');
        if (button) {
            button.textContent = 'Zoom to Region';
            button.classList.remove('active');
        }
        rebuildVisualization();
    }

    function rebuildVisualization() {
        d3.select('#lollipopPlot').selectAll('*').remove();
        createVisualization();
    }

    function updateZoomStatus() {
        const indicator = document.getElementById('zoomStatus');
        if (indicator) {
            if (viewportStart !== null) {
                indicator.textContent = `Viewing positions ${viewportStart}-${viewportEnd}`;
                indicator.style.display = 'block';
            } else {
                indicator.textContent = '';
                indicator.style.display = 'none';
            }
        }
    }

    function getFilteredSites() {
        let sites = proteinData.sites;
        if (currentResidueFilter !== 'all') {
            sites = sites.filter(site => site.residue === currentResidueFilter);
        }
        if (showKnownOnly) {
            sites = sites.filter(site => site.known_positive);
        }
        return sites;
    }

    function getSiteColor(site) {
        let isPhosphocompetent = false;
        if (currentFDRThreshold === 0.05) isPhosphocompetent = site.fdr_05;
        else if (currentFDRThreshold === 0.02) isPhosphocompetent = site.fdr_02;
        else if (currentFDRThreshold === 0.01) isPhosphocompetent = site.fdr_01;
        return isPhosphocompetent ? '#10B981' : '#6B7280';
    }

    function updateVisualization() {
        if (!proteinData) return;
        rebuildVisualization();
    }

    function createTooltip() {
        tooltip = d3.select('body')
            .append('div')
            .attr('class', 'viz-tooltip')
            .style('position', 'absolute')
            .style('background-color', '#1A202C')
            .style('border', '1px solid #4B5563')
            .style('border-radius', '8px')
            .style('padding', '12px')
            .style('pointer-events', 'none')
            .style('opacity', 0)
            .style('z-index', '1000')
            .style('box-shadow', '0 4px 6px rgba(0, 0, 0, 0.4)')
            .style('color', '#F9FAFB')
            .style('font-size', '14px');
    }

    function showTooltip(event, d) {
        // Get the full residue name
        const residueName = d.residue === 'S' ? 'Serine' :
                           d.residue === 'T' ? 'Threonine' :
                           d.residue === 'Y' ? 'Tyrosine' : 'Unknown';

        tooltip
            .style('opacity', 1)
            .html(`
                <div style="margin-bottom: 8px; font-weight: 600; color: #8B5CF6;">
                    Position ${d.position} (${residueName})
                </div>
                <div style="margin-bottom: 4px;">
                    <span style="color: #9CA3AF;">Probability:</span> 
                    <span style="font-weight: 500;">${(d.probability_calibrated * 100).toFixed(1)}%</span>
                </div>
                ${d.known_positive ? '<div style="color: #EAB308; font-weight: 500;">✓ Known Site</div>' : ''}
                <div style="margin-top: 8px; color: #9CA3AF; font-size: 12px;">
                    Click for detailed kinase info
                </div>
            `)
            .style('left', (event.pageX + 15) + 'px')
            .style('top', (event.pageY - 15) + 'px');
    }

    function hideTooltip() {
        tooltip.style('opacity', 0);
    }

    function showSiteDetails(event, d) {
        const panel = document.getElementById('siteDetailsPanel');
        const content = document.getElementById('panelContent');
        if (!panel || !content) return;

        let kinaseHTML = '<div style="margin-top: 16px;">';
        kinaseHTML += '<h4 style="margin-bottom: 12px; color: #8B5CF6;">Top Kinases</h4>';

        if (d.kinase_scores) {
            const sortedKinases = Object.entries(d.kinase_scores)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 15);

            kinaseHTML += '<div class="kinase-list">';
            sortedKinases.forEach(([kinase, score]) => {
                kinaseHTML += `
                    <div style="margin-bottom: 8px;">
                        <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                            <span style="font-weight: 500;">${kinase}</span>
                            <span style="color: #9CA3AF;">${score.toFixed(1)}%</span>
                        </div>
                        <div style="background-color: #2D3748; height: 6px; border-radius: 3px; overflow: hidden;">
                            <div style="background: linear-gradient(90deg, #8B5CF6, #6366F1); height: 100%; width: ${score}%; transition: width 0.3s;"></div>
                        </div>
                    </div>
                `;
            });
            kinaseHTML += '</div>';
        } else {
            kinaseHTML += '<p style="color: #9CA3AF;">No kinase data available</p>';
        }
        kinaseHTML += '</div>';

        content.innerHTML = `
            <div>
                <div style="background-color: #2D3748; padding: 16px; border-radius: 8px; margin-bottom: 16px;">
                    <div style="font-size: 24px; font-weight: 700; color: #8B5CF6; margin-bottom: 8px;">
                        Position ${d.position}
                    </div>
                    <div style="font-size: 18px; color: #D1D5DB; margin-bottom: 12px;">
                        ${d.residue === 'S' ? 'Serine' : d.residue === 'T' ? 'Threonine' : 'Tyrosine'}
                    </div>
                    ${d.known_positive ? '<div style="color: #EAB308; font-weight: 600;">✓ Known Phosphorylation Site</div>' : ''}
                </div>
                
                <div style="margin-bottom: 20px;">
                    <h4 style="color: #D1D5DB; margin-bottom: 8px;">Phosphorylation Prediction</h4>
                    <div style="background-color: #2D3748; padding: 12px; border-radius: 8px;">
                        <div style="margin-bottom: 8px;">
                            <span style="color: #9CA3AF;">Calibrated Probability:</span>
                            <span style="color: #10B981; font-weight: 600; font-size: 18px; margin-left: 8px;">
                                ${(d.probability_calibrated * 100).toFixed(1)}%
                            </span>
                        </div>
                        <div style="margin-bottom: 8px;">
                            <span style="color: #9CA3AF;">Raw Probability:</span>
                            <span style="font-weight: 500; margin-left: 8px;">
                                ${(d.probability_raw * 100).toFixed(1)}%
                            </span>
                        </div>
                        <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #4B5563;">
                            <div style="color: #9CA3AF; font-size: 12px; margin-bottom: 4px;">FDR Thresholds:</div>
                            <div style="display: flex; gap: 12px;">
                                <span style="color: ${d.fdr_05 ? '#10B981' : '#6B7280'};">
                                    ${d.fdr_05 ? '✓' : '✗'} 5%
                                </span>
                                <span style="color: ${d.fdr_02 ? '#10B981' : '#6B7280'};">
                                    ${d.fdr_02 ? '✓' : '✗'} 2%
                                </span>
                                <span style="color: ${d.fdr_01 ? '#10B981' : '#6B7280'};">
                                    ${d.fdr_01 ? '✓' : '✗'} 1%
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
                
                ${kinaseHTML}
            </div>
        `;

        panel.classList.add('active');
    }

    function hideSiteDetailsPanel() {
        const panel = document.getElementById('siteDetailsPanel');
        if (panel) {
            panel.classList.remove('active');
        }
        // Clear highlight when closing panel
        highlightedSiteId = null;
        plotGroup.selectAll('.lollipop').classed('highlighted', false);
        plotGroup.selectAll('.lollipop-head')
            .transition()
            .duration(200)
            .attr('r', d => d.known_positive ? 7 : 5)
            .style('filter', 'none');
    }

    function populateKinaseDropdown() {
        const select = document.getElementById('kinaseSelect');
        if (!select || !proteinData || !proteinData.sites.length) return;
        const siteWithKinases = proteinData.sites.find(s => s.kinase_scores);
        if (!siteWithKinases) return;
        const kinases = Object.keys(siteWithKinases.kinase_scores).sort();
        kinases.forEach(kinase => {
            const option = document.createElement('option');
            option.value = kinase;
            option.textContent = kinase;
            select.appendChild(option);
        });
        select.addEventListener('change', function() {
            if (this.value) showKinaseProfile(this.value);
        });
    }

    function showKinaseProfile(kinaseName) {
        const container = document.getElementById('kinaseProfile');
        if (!container) return;
        const profileData = proteinData.sites
            .filter(site => site.kinase_scores && site.kinase_scores[kinaseName] !== undefined)
            .map(site => ({
                position: site.position,
                score: site.kinase_scores[kinaseName],
                residue: site.residue
            }));
        container.innerHTML = `
            <h3 style="margin-bottom: 16px; color: #D1D5DB;">${kinaseName} Specificity Profile</h3>
            <div id="kinaseProfileChart" style="min-height: 200px;"></div>
        `;
        const chartDiv = document.getElementById('kinaseProfileChart');
        let html = '<div style="max-height: 400px; overflow-y: auto;">';
        profileData.forEach(d => {
            html += `
                <div style="margin-bottom: 8px; padding: 8px; background-color: #2D3748; border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                        <span>Position ${d.position} (${d.residue})</span>
                        <span style="color: #9CA3AF;">${d.score.toFixed(1)}%</span>
                    </div>
                    <div style="background-color: #1A202C; height: 6px; border-radius: 3px; overflow: hidden;">
                        <div style="background: linear-gradient(90deg, #EC4899, #8B5CF6); height: 100%; width: ${d.score}%;"></div>
                    </div>
                </div>
            `;
        });
        html += '</div>';
        chartDiv.innerHTML = html;
    }

    function handleResize() {
        calculateDimensions();
        rebuildVisualization();
    }

    function exportAsCSV() {
        if (!proteinData) return;
        const headers = ['Position', 'Residue', 'Probability', 'Known_Site', 'FDR_05', 'FDR_02', 'FDR_01'];
        let csv = headers.join(',') + '\n';
        proteinData.sites.forEach(site => {
            csv += [
                site.position,
                site.residue,
                site.probability_calibrated.toFixed(4),
                site.known_positive ? 'Yes' : 'No',
                site.fdr_05 ? 'Yes' : 'No',
                site.fdr_02 ? 'Yes' : 'No',
                site.fdr_01 ? 'Yes' : 'No'
            ].join(',') + '\n';
        });
        downloadFile(csv, `${PROTEIN_ID}_phosphorylation.csv`, 'text/csv');
    }

    function exportAsJSON() {
        if (!proteinData) return;
        const json = JSON.stringify(proteinData, null, 2);
        downloadFile(json, `${PROTEIN_ID}_phosphorylation.json`, 'application/json');
    }

    function downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    function showError(message) {
        const container = document.getElementById('lollipopPlot');
        if (container) {
            container.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: center; min-height: 400px; color: #EF4444;">
                    <div style="text-align: center;">
                        <svg style="width: 48px; height: 48px; margin: 0 auto 16px;" viewBox="0 0 24 24" fill="none">
                            <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/>
                            <path d="M12 8V12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                            <circle cx="12" cy="16" r="1" fill="currentColor"/>
                        </svg>
                        <div style="font-size: 18px; font-weight: 600;">${message}</div>
                    </div>
                </div>
            `;
        }
    }

    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();