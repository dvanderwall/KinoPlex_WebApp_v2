/**
 * KinoPlex Visualization Module
 * Creates an interactive lollipop plot of phosphorylation sites
 *
 * The lollipop plot is a brilliant visualization choice for this data because it
 * solves a key challenge: how do you show both the sequential position of sites
 * along a protein AND their quantitative prediction values? Each "lollipop" has:
 * - A stem that rises from the position axis
 * - A circle at the top whose height represents the probability
 * - Color encoding for whether the site passes FDR threshold
 *
 * This creates an intuitive visual language where taller lollipops are more likely
 * to be phosphorylated, and you can scan horizontally to see the distribution
 * of sites across the protein sequence.
 */

(function() {
    'use strict';

    // Check if we're on the protein page (PROTEIN_ID is set in the template)
    if (typeof PROTEIN_ID === 'undefined') {
        console.log('Not on protein page, skipping visualization initialization');
        return;
    }

    // Global state for the visualization
    let proteinData = null;
    let currentFDRThreshold = 0.05;
    let currentResidueFilter = 'all';
    let showKnownOnly = false;

    // D3 visualization objects
    let svg, xScale, yScale, tooltip;

    // Dimensions for the plot
    const margin = { top: 40, right: 40, bottom: 80, left: 80 };
    let width, height;

    /**
     * Initialize the visualization
     * This is called when the page loads
     */
    function init() {
        console.log('Initializing visualization for protein:', PROTEIN_ID);

        // Set up control event listeners
        setupControls();

        // Calculate dimensions based on container size
        calculateDimensions();

        // Load the protein data from the API
        loadProteinData();

        // Handle window resize
        window.addEventListener('resize', debounce(handleResize, 250));
    }

    /**
     * Set up event listeners for the control panel
     * These allow users to customize how they view the data
     */
    function setupControls() {
        // FDR threshold buttons
        document.querySelectorAll('[data-fdr]').forEach(button => {
            button.addEventListener('click', function() {
                // Update active state
                document.querySelectorAll('[data-fdr]').forEach(b => b.classList.remove('active'));
                this.classList.add('active');

                // Update threshold and redraw
                currentFDRThreshold = parseFloat(this.getAttribute('data-fdr'));
                updateVisualization();
            });
        });

        // Residue type filter buttons
        document.querySelectorAll('[data-residue]').forEach(button => {
            button.addEventListener('click', function() {
                document.querySelectorAll('[data-residue]').forEach(b => b.classList.remove('active'));
                this.classList.add('active');

                currentResidueFilter = this.getAttribute('data-residue');
                updateVisualization();
            });
        });

        // Known sites only checkbox
        const knownOnlyCheckbox = document.getElementById('showKnownOnly');
        if (knownOnlyCheckbox) {
            knownOnlyCheckbox.addEventListener('change', function() {
                showKnownOnly = this.checked;
                updateVisualization();
            });
        }

        // Close panel button
        const closePanelButton = document.getElementById('closePanelButton');
        if (closePanelButton) {
            closePanelButton.addEventListener('click', hideSiteDetailsPanel);
        }

        // Export buttons
        document.getElementById('exportCSV')?.addEventListener('click', exportAsCSV);
        document.getElementById('exportJSON')?.addEventListener('click', exportAsJSON);
    }

    /**
     * Calculate dimensions for the SVG based on container size
     * This ensures the plot is responsive and fills available space
     */
    function calculateDimensions() {
        const container = document.getElementById('lollipopPlot');
        if (!container) return;

        const containerWidth = container.clientWidth;
        width = containerWidth - margin.left - margin.right;
        height = 500 - margin.top - margin.bottom;
    }

    /**
     * Load protein data from the API
     * This is the first step in the visualization pipeline
     */
    async function loadProteinData() {
        try {
            const response = await fetch(`/api/protein/${PROTEIN_ID}`);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            proteinData = data;

            console.log(`Loaded ${data.sites.length} sites for protein ${PROTEIN_ID}`);

            // Create the visualization
            createVisualization();

            // Populate kinase dropdown
            populateKinaseDropdown();

        } catch (error) {
            console.error('Failed to load protein data:', error);
            showError('Failed to load protein data. Please try again.');
        }
    }

    /**
     * Create the initial D3 visualization
     * This sets up the SVG canvas and draws the first version of the plot
     */
    function createVisualization() {
        if (!proteinData || !proteinData.sites.length) {
            showError('No phosphorylation sites found for this protein');
            return;
        }

        // Remove loading spinner
        const container = document.getElementById('lollipopPlot');
        container.innerHTML = '';

        // Create SVG element
        // We use D3's selection API to create and manipulate DOM elements
        svg = d3.select('#lollipopPlot')
            .append('svg')
            .attr('width', width + margin.left + margin.right)
            .attr('height', height + margin.top + margin.bottom)
            .append('g')
            .attr('transform', `translate(${margin.left},${margin.top})`);

        // Create scales
        // Scales are D3's way of mapping data values to visual properties
        // Think of them as mathematical functions: input domain -> output range

        // X scale: position in protein sequence -> horizontal pixel position
        xScale = d3.scaleLinear()
            .domain([0, d3.max(proteinData.sites, d => d.position) + 10])
            .range([0, width]);

        // Y scale: probability (0 to 1) -> vertical pixel position
        // Note: SVG coordinates have origin at top-left, so we reverse the range
        yScale = d3.scaleLinear()
            .domain([0, 1])
            .range([height, 0]);

        // Add axes
        // Axes provide the visual reference frame for understanding the data
        addAxes();

        // Draw the lollipops
        drawLollipops();

        // Add tooltip
        // Tooltips show detailed information on hover
        createTooltip();
    }

    /**
     * Add X and Y axes to the plot
     * Axes are critical for data interpretation - they provide the measuring stick
     */
    function addAxes() {
        // X axis - protein position
        const xAxis = d3.axisBottom(xScale)
            .ticks(10)
            .tickFormat(d => d.toFixed(0));

        svg.append('g')
            .attr('class', 'x-axis')
            .attr('transform', `translate(0,${height})`)
            .call(xAxis)
            .selectAll('text')
            .style('fill', '#9CA3AF')
            .style('font-size', '12px');

        // X axis line color
        svg.select('.x-axis path')
            .style('stroke', '#4B5563');

        svg.selectAll('.x-axis .tick line')
            .style('stroke', '#4B5563');

        // Y axis - probability
        const yAxis = d3.axisLeft(yScale)
            .ticks(5)
            .tickFormat(d => d.toFixed(1));

        svg.append('g')
            .attr('class', 'y-axis')
            .call(yAxis)
            .selectAll('text')
            .style('fill', '#9CA3AF')
            .style('font-size', '12px');

        svg.select('.y-axis path')
            .style('stroke', '#4B5563');

        svg.selectAll('.y-axis .tick line')
            .style('stroke', '#4B5563');

        // Axis labels
        svg.append('text')
            .attr('class', 'axis-label')
            .attr('text-anchor', 'middle')
            .attr('x', width / 2)
            .attr('y', height + 50)
            .style('fill', '#D1D5DB')
            .style('font-size', '14px')
            .style('font-weight', '500')
            .text('Position in Protein Sequence');

        svg.append('text')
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
     * Draw the lollipops representing phosphorylation sites
     * This is the heart of the visualization
     */
    function drawLollipops() {
        // Filter sites based on current settings
        const filteredSites = getFilteredSites();

        // Group for all lollipops
        const lollipops = svg.selectAll('.lollipop')
            .data(filteredSites, d => d.site_id)
            .join(
                // Enter: new elements being added
                enter => {
                    const g = enter.append('g')
                        .attr('class', 'lollipop')
                        .style('cursor', 'pointer')
                        .on('click', showSiteDetails)
                        .on('mouseenter', showTooltip)
                        .on('mouseleave', hideTooltip);

                    // Lollipop stem (line from baseline to circle)
                    g.append('line')
                        .attr('class', 'lollipop-stem')
                        .attr('x1', d => xScale(d.position))
                        .attr('x2', d => xScale(d.position))
                        .attr('y1', height)
                        .attr('y2', height)  // Start at baseline, will animate up
                        .style('stroke', d => getSiteColor(d))
                        .style('stroke-width', 2)
                        .style('opacity', 0.7);

                    // Lollipop head (circle)
                    g.append('circle')
                        .attr('class', 'lollipop-head')
                        .attr('cx', d => xScale(d.position))
                        .attr('cy', height)  // Start at baseline, will animate up
                        .attr('r', 0)  // Start with radius 0, will animate to full size
                        .style('fill', d => getSiteColor(d))
                        .style('stroke', d => d.known_positive ? '#EAB308' : 'none')
                        .style('stroke-width', d => d.known_positive ? 3 : 0);

                    // Animate entry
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
                // Update: elements that already exist
                update => {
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
                // Exit: elements being removed
                exit => {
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
     * Get filtered sites based on current filter settings
     *
     * IMPORTANT: FDR threshold does NOT filter sites - it only affects coloring.
     * All S/T/Y sites are always shown. Only residue type and "known only" actually filter.
     *
     * This implements the business logic for which sites to show
     */
    function getFilteredSites() {
        let sites = proteinData.sites;

        // FDR threshold does NOT filter - it only affects color in getSiteColor()
        // All sites should be visible regardless of their FDR status

        // Filter by residue type (if user selects specific residue)
        if (currentResidueFilter !== 'all') {
            sites = sites.filter(site => site.residue === currentResidueFilter);
        }

        // Filter by known sites only (if checkbox is checked)
        if (showKnownOnly) {
            sites = sites.filter(site => site.known_positive);
        }

        return sites;
    }

    /**
     * Determine the color for a site based on phosphocompetency
     * Green = passes FDR threshold, Gray = doesn't pass
     */
    function getSiteColor(site) {
        let isPhosphocompetent = false;

        if (currentFDRThreshold === 0.05) isPhosphocompetent = site.fdr_05;
        else if (currentFDRThreshold === 0.02) isPhosphocompetent = site.fdr_02;
        else if (currentFDRThreshold === 0.01) isPhosphocompetent = site.fdr_01;

        return isPhosphocompetent ? '#10B981' : '#6B7280';
    }

    /**
     * Update the visualization when filters change
     * This redraws the plot with the new filtered dataset
     */
    function updateVisualization() {
        if (!proteinData) return;
        drawLollipops();
    }

    /**
     * Create tooltip for showing site information on hover
     */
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

    /**
     * Show tooltip on hover
     */
    function showTooltip(event, d) {
        tooltip
            .style('opacity', 1)
            .html(`
                <div style="margin-bottom: 8px; font-weight: 600; color: #8B5CF6;">
                    Position ${d.position} (${d.residue})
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

    /**
     * Hide tooltip
     */
    function hideTooltip() {
        tooltip.style('opacity', 0);
    }

    /**
     * Show detailed site information in side panel
     */
    function showSiteDetails(event, d) {
        const panel = document.getElementById('siteDetailsPanel');
        const content = document.getElementById('panelContent');

        if (!panel || !content) return;

        // Build kinase specificity table
        let kinaseHTML = '<div style="margin-top: 16px;">';
        kinaseHTML += '<h4 style="margin-bottom: 12px; color: #8B5CF6;">Top Kinases</h4>';

        if (d.kinase_scores) {
            // Sort kinases by score
            const sortedKinases = Object.entries(d.kinase_scores)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 15);  // Top 15 kinases

            kinaseHTML += '<div class="kinase-list">';
            sortedKinases.forEach(([kinase, score]) => {
                const barWidth = score;  // Score is already a percentage
                kinaseHTML += `
                    <div style="margin-bottom: 8px;">
                        <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                            <span style="font-weight: 500;">${kinase}</span>
                            <span style="color: #9CA3AF;">${score.toFixed(1)}%</span>
                        </div>
                        <div style="background-color: #2D3748; height: 6px; border-radius: 3px; overflow: hidden;">
                            <div style="background: linear-gradient(90deg, #8B5CF6, #6366F1); height: 100%; width: ${barWidth}%; transition: width 0.3s;"></div>
                        </div>
                    </div>
                `;
            });
            kinaseHTML += '</div>';
        } else {
            kinaseHTML += '<p style="color: #9CA3AF;">No kinase data available</p>';
        }
        kinaseHTML += '</div>';

        // Populate panel content
        content.innerHTML = `
            <div>
                <div style="background-color: #2D3748; padding: 16px; border-radius: 8px; margin-bottom: 16px;">
                    <div style="font-size: 24px; font-weight: 700; color: #8B5CF6; margin-bottom: 8px;">
                        Position ${d.position}
                    </div>
                    <div style="font-size: 18px; color: #D1D5DB; margin-bottom: 12px;">
                        ${d.residue === 'S' ? 'Serine' : d.residue === 'T' ? 'Threonine' : 'Tyrosine'}
                    </div>
                    ${d.known_positive ? '<div style="color: #EAB308; font-weight: 600; display: flex; align-items: center; gap: 8px;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M9 12L11 14L15 10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/></svg> Known Phosphorylation Site</div>' : ''}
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

        // Show panel
        panel.classList.add('active');
    }

    /**
     * Hide site details panel
     */
    function hideSiteDetailsPanel() {
        const panel = document.getElementById('siteDetailsPanel');
        if (panel) {
            panel.classList.remove('active');
        }
    }

    /**
     * Populate the kinase dropdown menu
     */
    function populateKinaseDropdown() {
        const select = document.getElementById('kinaseSelect');
        if (!select || !proteinData || !proteinData.sites.length) return;

        // Get all unique kinases from the first site that has kinase data
        const siteWithKinases = proteinData.sites.find(s => s.kinase_scores);
        if (!siteWithKinases) return;

        const kinases = Object.keys(siteWithKinases.kinase_scores).sort();

        // Populate dropdown
        kinases.forEach(kinase => {
            const option = document.createElement('option');
            option.value = kinase;
            option.textContent = kinase;
            select.appendChild(option);
        });

        // Add change listener
        select.addEventListener('change', function() {
            if (this.value) {
                showKinaseProfile(this.value);
            }
        });
    }

    /**
     * Show kinase profile across all sites
     */
    function showKinaseProfile(kinaseName) {
        const container = document.getElementById('kinaseProfile');
        if (!container) return;

        // Get profile data for this kinase
        const profileData = proteinData.sites
            .filter(site => site.kinase_scores && site.kinase_scores[kinaseName] !== undefined)
            .map(site => ({
                position: site.position,
                score: site.kinase_scores[kinaseName],
                residue: site.residue
            }));

        // Create a simple bar chart of the kinase profile
        container.innerHTML = `
            <h3 style="margin-bottom: 16px; color: #D1D5DB;">${kinaseName} Specificity Profile</h3>
            <div id="kinaseProfileChart" style="min-height: 200px;"></div>
        `;

        // You could create a detailed D3 chart here
        // For now, show a simple list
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

    /**
     * Handle window resize
     */
    function handleResize() {
        calculateDimensions();

        // Remove old SVG and redraw
        d3.select('#lollipopPlot svg').remove();
        createVisualization();
    }

    /**
     * Export data as CSV
     */
    function exportAsCSV() {
        if (!proteinData) return;

        // Build CSV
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

        // Download
        downloadFile(csv, `${PROTEIN_ID}_phosphorylation.csv`, 'text/csv');
    }

    /**
     * Export data as JSON
     */
    function exportAsJSON() {
        if (!proteinData) return;

        const json = JSON.stringify(proteinData, null, 2);
        downloadFile(json, `${PROTEIN_ID}_phosphorylation.json`, 'application/json');
    }

    /**
     * Utility: Download a file
     */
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

    /**
     * Show error message
     */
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

    /**
     * Utility: Debounce function
     */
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

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();