import { Injectable } from '@angular/core';
import { ChartConfiguration } from 'chart.js';

export type PdfChartData = ChartConfiguration<'line' | 'scatter' | 'bar' | 'pie' | 'doughnut'>['data'];

export interface StatItem {
  label: string;
  value: string;
  color: string;
}

export interface TableColumn {
  header: string;
  dataKey: string;
  width?: number;
}

export interface TableData {
  title: string;
  columns: TableColumn[];
  data: any[];
}

/** Optional per-chart axis titles (defaults to config.axisLabels). */
export interface PdfChartItem {
  title: string;
  data: PdfChartData;
  color: string;
  xAxisLabel?: string;
  yAxisLabel?: string;
}

export interface PdfReportConfig {
  title: string;
  statsTitle: string;
  chartsTitle: string;
  stats: StatItem[];
  charts: PdfChartItem[];
  tables?: TableData[];
  axisLabels: {
    value: string;
    time: string;
  };
  fileName: string;
  // Standardized layout options
  layout?: {
    showStats?: boolean;
    showCharts?: boolean;
    showTables?: boolean;
    chartsPerRow?: number;
    statsPerRow?: number;
  };
}

@Injectable({
  providedIn: 'root'
})
export class PdfReportService {

  constructor() { }

  // Helper method to calculate dynamic y-axis range for better sensitivity visualization
  private calculateDynamicYAxis(chartData: any): { min: number; max: number } {
    if (!chartData || !chartData.datasets || chartData.datasets.length === 0) {
      return { min: 0, max: 100 };
    }

    // Collect all data points from all datasets
    const allValues: number[] = [];
    chartData.datasets.forEach((dataset: any) => {
      if (dataset.data && Array.isArray(dataset.data)) {
        dataset.data.forEach((value: any) => {
          // Handle both number format and {x, y} format
          if (typeof value === 'number' && !isNaN(value)) {
            allValues.push(value);
          } else if (value && typeof value === 'object' && typeof value.y === 'number' && !isNaN(value.y)) {
            allValues.push(value.y);
          }
        });
      }
    });

    if (allValues.length === 0) {
      return { min: 0, max: 100 };
    }

    const minValue = Math.min(...allValues);
    const maxValue = Math.max(...allValues);
    const range = maxValue - minValue;

    // Add 10% padding on both sides for better visualization
    const padding = range * 0.1;
    const paddedMin = minValue - padding;
    const paddedMax = maxValue + padding;

    return {
      min: Math.max(0, paddedMin), // Don't go below 0 for apogee values
      max: paddedMax
    };
  }

  private hexToRgb(hex: string): number[] {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? [
      parseInt(result[1], 16),
      parseInt(result[2], 16),
      parseInt(result[3], 16)
    ] : [108, 117, 125]; // Default gray
  }

  async generatePdfReport(config: PdfReportConfig): Promise<void> {
    try {
      const jsPDF = await import('jspdf');
      const autoTable = await import('jspdf-autotable');
      const html2canvas = await import('html2canvas');

      const pdf = new jsPDF.default('p', 'mm', 'a4');
      
      let yPosition = 20;

      // Set default layout options (Pressure page format)
      const layout = {
        showStats: true,
        showCharts: true,
        showTables: true,
        chartsPerRow: 2,
        statsPerRow: 3,
        ...config.layout
      };

      // Helper function to draw background on current page
      const drawPageBackground = () => {
        const bgColor = [44, 44, 44]; // #2c2c2c in RGB
        pdf.setFillColor(bgColor[0], bgColor[1], bgColor[2]);
        pdf.rect(0, 0, 210, 297, 'F');
      };
      
      // Draw background on first page
      drawPageBackground();
      
      // Add title with Unicode support for Turkish characters
      pdf.setFontSize(20);
      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(255, 255, 255); // White text for dark background
      // Use proper encoding for Turkish characters
      const titleText = config.title.replace(/[ğĞıİöÖüÜşŞçÇ]/g, (char) => {
        const map: { [key: string]: string } = {
          'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I',
          'ö': 'o', 'Ö': 'O', 'ü': 'u', 'Ü': 'U',
          'ş': 's', 'Ş': 'S', 'ç': 'c', 'Ç': 'C'
        };
        return map[char] || char;
      });
      pdf.text(titleText, 105, yPosition, { align: 'center' });
      yPosition += 10;

      // Add decorative line under title (same color as footer)
      pdf.setDrawColor(108, 122, 137);
      pdf.setLineWidth(1);
      pdf.line(30, yPosition, 180, yPosition);
      yPosition += 10;

      // Add stats section (if enabled)
      if (layout.showStats && config.stats && config.stats.length > 0) {
        yPosition = this.addStatsSection(pdf, config, layout, yPosition);
      }

      // Add charts section (if enabled)
      if (layout.showCharts && config.charts && config.charts.length > 0) {
        yPosition = await this.addChartsSection(pdf, config, layout, yPosition, drawPageBackground);
      }


      // Add tables section (if enabled)
      if (layout.showTables && config.tables && config.tables.length > 0) {
        yPosition = await this.addTablesSection(pdf, config, yPosition, drawPageBackground);
      }

      // Add footer to all pages
      this.addFooterToAllPages(pdf);

      // Save the PDF
      pdf.save(config.fileName);
    } catch (error) {
      console.error('PDF generation error:', error);
      // Fallback to window.print if PDF generation fails
      window.print();
    }
  }

  // Helper method to add stats section
  private addStatsSection(pdf: any, config: PdfReportConfig, layout: any, yPosition: number): number {
    pdf.setFontSize(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(255, 255, 255); // White text for dark background
    // Convert Turkish characters for stats title
    const statsTitleText = this.convertTurkishChars(config.statsTitle);
    pdf.text(statsTitleText, 105, yPosition, { align: 'center' });
    yPosition += 8;

    const cardWidth = 50;
    const cardHeight = 15;
    const cardsPerRow = layout.statsPerRow;
    const cardSpacing = 6;
    
    config.stats.forEach((stat, index) => {
      const row = Math.floor(index / cardsPerRow);
      const col = index % cardsPerRow;
      
      const pageWidth = 210;
      const margin = 20;
      const availableWidth = pageWidth - (2 * margin);
      const totalCardsWidth = (cardsPerRow * cardWidth) + ((cardsPerRow - 1) * cardSpacing);
      const startX = margin + (availableWidth - totalCardsWidth) / 2;
      
      const xPos = startX + col * (cardWidth + cardSpacing);
      const yPos = yPosition + row * (cardHeight + cardSpacing);
      
      // Draw shadow effect
      pdf.setFillColor(220, 220, 220);
      pdf.roundedRect(xPos + 1, yPos + 1, cardWidth, cardHeight, 3, 3, 'F');
      
      // Draw card background - lighter/whiter for better visibility
      pdf.setFillColor(250, 250, 250); // Very light gray/white background
      pdf.roundedRect(xPos, yPos, cardWidth, cardHeight, 3, 3, 'F');
      
      // Draw border
      pdf.setDrawColor(200, 200, 200);
      pdf.setLineWidth(0.3);
      pdf.roundedRect(xPos, yPos, cardWidth, cardHeight, 3, 3);
      
      // Add stat label
      pdf.setFontSize(7);
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(80, 80, 80); // Dark gray for label on white background
      const labelText = this.convertTurkishChars(stat.label);
      pdf.text(labelText, xPos + cardWidth/2, yPos + 6, { align: 'center' });
      
      // Add stat value
      pdf.setFontSize(10);
      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(0, 0, 0); // Black text for value on white background
      const valueText = this.convertTurkishChars(stat.value);
      pdf.text(valueText, xPos + cardWidth/2, yPos + 13, { align: 'center' });
    });
    
    const totalRows = Math.ceil(config.stats.length / cardsPerRow);
    return yPosition + totalRows * (cardHeight + cardSpacing) + 10;
  }

  // Helper method to add charts section
  private async addChartsSection(pdf: any, config: PdfReportConfig, layout: any, yPosition: number, drawPageBackground?: () => void): Promise<number> {
    pdf.setFontSize(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(255, 255, 255); // White text for dark background
    const chartsTitleText = this.convertTurkishChars(config.chartsTitle);
    pdf.text(chartsTitleText, 105, yPosition, { align: 'center' });
    yPosition += 10;

    const { Chart } = await import('chart.js/auto');
    const html2canvas = await import('html2canvas');
    
    const chartsPerRow = layout.chartsPerRow;
    
    // Calculate base chart dimensions
    let baseChartHeight, baseChartWidth;
    if (chartsPerRow === 1) {
      baseChartHeight = 90;
      baseChartWidth = 160;
    } else if (chartsPerRow === 2) {
      baseChartHeight = 60;
      baseChartWidth = 70;
    } else {
      baseChartHeight = 60;
      baseChartWidth = 60;
    }
    const chartSpacing = 10;
    
    // Calculate total height needed for all charts
    const totalRows = Math.ceil(config.charts.length / chartsPerRow);
    const totalChartsHeight = (totalRows * baseChartHeight) + ((totalRows - 1) * chartSpacing);
    
    // Check if all charts fit on first page (considering footer at ~285mm)
    const maxAvailableHeight = 265 - yPosition; // Leave space for footer
    let scaleFactor = 1.0;
    
    if (totalChartsHeight > maxAvailableHeight && maxAvailableHeight > 0) {
      // Calculate scale factor to fit all charts on first page
      scaleFactor = maxAvailableHeight / totalChartsHeight;
      // Don't scale too small - minimum 0.7 scale
      scaleFactor = Math.max(scaleFactor, 0.7);
    }
    
    // Apply scale factor to chart dimensions
    const chartHeight = baseChartHeight * scaleFactor;
    const chartWidth = baseChartWidth * scaleFactor;
    
    // Check if we have a single chart for dynamic sizing
    const isSingleChart = config.charts.length === 1;
    const isLargeChart = config.charts.length <= 2;
    
    for (let i = 0; i < config.charts.length; i += chartsPerRow) {
      const chartsInRow = config.charts.slice(i, i + chartsPerRow);
      const chartContainers = [];
      
      for (let j = 0; j < chartsInRow.length; j++) {
        const chartConfig = chartsInRow[j];
        
        // Improved sizing for better page fit - apply scale factor
        let containerWidth, containerHeight, canvasWidth, canvasHeight;
        
        if (chartsPerRow === 1) {
          // Single chart per row - use full width
          containerWidth = `${700 * scaleFactor}px`;
          containerHeight = `${400 * scaleFactor}px`;
          canvasWidth = 640 * scaleFactor;
          canvasHeight = 320 * scaleFactor;
        } else if (chartsPerRow === 2) {
          // Two charts per row - smaller for better fit
          containerWidth = `${450 * scaleFactor}px`;
          containerHeight = `${300 * scaleFactor}px`;
          canvasWidth = 410 * scaleFactor;
          canvasHeight = 240 * scaleFactor;
        } else {
          // Three or more charts per row
          containerWidth = `${400 * scaleFactor}px`;
          containerHeight = `${300 * scaleFactor}px`;
          canvasWidth = 360 * scaleFactor;
          canvasHeight = 220 * scaleFactor;
        }
        
        const chartContainer = document.createElement('div');
        chartContainer.style.position = 'absolute';
        chartContainer.style.left = '-9999px';
        chartContainer.style.width = containerWidth;
        chartContainer.style.height = containerHeight;
        chartContainer.style.backgroundColor = '#2c2c2c';
        chartContainer.style.padding = '20px';
        chartContainer.style.border = '1px solid #666';
        chartContainer.style.borderRadius = '8px';
        chartContainer.style.boxSizing = 'border-box';

        const chartTitle = document.createElement('h3');
        chartTitle.textContent = this.convertTurkishChars(chartConfig.title);
        chartTitle.style.fontSize = chartsPerRow === 1 ? '20px' : (chartsPerRow === 2 ? '16px' : '14px');
        chartTitle.style.fontWeight = 'bold';
        chartTitle.style.marginBottom = '10px';
        chartTitle.style.color = '#ffffff';
        chartTitle.style.borderLeft = `4px solid ${chartConfig.color}`;
        chartTitle.style.paddingLeft = '10px';
        chartTitle.style.marginTop = '0px';
        chartTitle.style.height = '25px';
        chartTitle.style.display = 'flex';
        chartTitle.style.alignItems = 'center';
        chartContainer.appendChild(chartTitle);

        const canvas = document.createElement('canvas');
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        canvas.style.width = canvasWidth + 'px';
        canvas.style.height = canvasHeight + 'px';
        chartContainer.appendChild(canvas);

        document.body.appendChild(chartContainer);
        chartContainers.push(chartContainer);

        const ctx = canvas.getContext('2d');
        if (ctx && chartConfig.data) {
          // Determine chart type from dataset
          const chartType = chartConfig.data.datasets[0]?.type || 'line';
          
          // Configure options based on chart type
          let chartOptions: any = {
            responsive: false,
            maintainAspectRatio: false,
            plugins: { 
              legend: { 
                display: chartType === 'pie' || chartType === 'doughnut',
                labels: {
                  color: '#ffffff',
                  font: { size: 11, weight: 'bold' }
                }
              }, 
              tooltip: { enabled: false },
              backgroundColor: '#2c2c2c'
            },
            layout: {
              padding: {
                top: 15,
                bottom: 15,
                left: 15,
                right: 15
              }
            }
          };
          
          if (chartType === 'pie' || chartType === 'doughnut') {
            // Pie/doughnut chart configuration - no scales needed
            chartOptions.elements = {
              arc: {
                borderWidth: 2,
                borderColor: '#333'
              }
            };
          } else {
            // Configure scales for other chart types
            let scalesConfig: any = {};
            
            if (chartType === 'bar') {
              // Bar chart configuration
              scalesConfig = {
                y: {
                  type: 'linear',
                  beginAtZero: true,
                  grid: { color: 'rgba(255,255,255,0.2)', lineWidth: 1 },
                  ticks: { color: '#ffffff', font: { size: 12 } },
                  title: { 
                    display: true, 
                    text: this.convertTurkishChars(config.axisLabels.value), 
                    color: '#ffffff', 
                    font: { size: 14, weight: 'bold' } 
                  }
                },
                x: {
                  type: 'category',
                  grid: { color: 'rgba(255,255,255,0.2)', lineWidth: 1 },
                  ticks: { color: '#ffffff', font: { size: 12 } },
                  title: { 
                    display: true, 
                    text: this.convertTurkishChars(config.axisLabels.time), 
                    color: '#ffffff', 
                    font: { size: 14, weight: 'bold' } 
                  }
                }
              };
            } else {
              // Line/scatter chart configuration with dynamic y-axis scaling
              const yAxisConfig = this.calculateDynamicYAxis(chartConfig.data);
              scalesConfig = {
                y: {
                  type: 'linear',
                  beginAtZero: false,
                  min: yAxisConfig.min,
                  max: yAxisConfig.max,
                  grid: { color: 'rgba(255,255,255,0.2)', lineWidth: 1 },
                  ticks: { color: '#ffffff', font: { size: 12 } },
                  title: { 
                    display: true, 
                    text: this.convertTurkishChars(chartConfig.yAxisLabel ?? config.axisLabels.value), 
                    color: '#ffffff', 
                    font: { size: 14, weight: 'bold' } 
                  }
                },
                x: {
                  type: 'linear',
                  grid: { color: 'rgba(255,255,255,0.2)', lineWidth: 1 },
                  ticks: { color: '#ffffff', font: { size: 12 } },
                  title: { 
                    display: true, 
                    text: this.convertTurkishChars(chartConfig.xAxisLabel ?? config.axisLabels.time), 
                    color: '#ffffff', 
                    font: { size: 14, weight: 'bold' } 
                  }
                }
              };
            }
            
            chartOptions.scales = scalesConfig;
            chartOptions.elements = { 
              line: { 
                borderWidth: 2.5, 
                tension: 0, 
                borderCapStyle: 'round', 
                borderJoinStyle: 'round',
                stepped: false,
                spanGaps: false
              }, 
              point: { radius: 0 } 
            };
            
            // Ensure datasets have correct settings for smooth lines
            if (chartConfig.data.datasets) {
              chartConfig.data.datasets.forEach((dataset: any) => {
                if (dataset.stepped === undefined) dataset.stepped = false;
                if (dataset.spanGaps === undefined) dataset.spanGaps = false;
                if (dataset.tension === undefined) dataset.tension = 0;
              });
            }
          }
          
          const chart = new Chart(ctx, {
            type: chartType as any,
            data: chartConfig.data,
            options: chartOptions
          });

          await new Promise(resolve => setTimeout(resolve, 200));
        }
      }

      const chartImages = [];
      for (const container of chartContainers) {
        const chartCanvas = await html2canvas.default(container, {
          scale: 1.5,
          useCORS: true,
          allowTaint: true,
          backgroundColor: '#2c2c2c',
          width: chartsPerRow === 1 ? 700 * scaleFactor : (chartsPerRow === 2 ? 450 * scaleFactor : 400 * scaleFactor),
          height: chartsPerRow === 1 ? 400 * scaleFactor : (chartsPerRow === 2 ? 300 * scaleFactor : 300 * scaleFactor),
          logging: false
        });
        chartImages.push(chartCanvas);
        document.body.removeChild(container);
      }

      // Use scaled chart dimensions (already calculated above)
      const scaledChartSpacing = chartSpacing * scaleFactor;
      
      // Since we've calculated scale factor to fit all charts on first page,
      // we don't need to check for page breaks here

      const pageWidth = 210;
      const margin = 25;
      const availableWidth = pageWidth - (2 * margin);
      const totalChartsWidth = (chartsInRow.length * chartWidth) + ((chartsInRow.length - 1) * scaledChartSpacing);
      const startX = margin + (availableWidth - totalChartsWidth) / 2;

      for (let k = 0; k < chartImages.length; k++) {
        const chartX = startX + k * (chartWidth + scaledChartSpacing);
        pdf.addImage(chartImages[k], 'PNG', chartX, yPosition, chartWidth, chartHeight);
      }

      yPosition += chartHeight + (15 * scaleFactor);
    }
    
    return yPosition;
  }

  // Helper method to add tables section
  private async addTablesSection(pdf: any, config: PdfReportConfig, yPosition: number, drawPageBackground?: () => void): Promise<number> {
    const autoTable = await import('jspdf-autotable');
    
    if (!config.tables) return yPosition;
    
    for (const table of config.tables) {
      if (yPosition > 200) {
        pdf.addPage();
        if (drawPageBackground) {
          drawPageBackground();
        }
        yPosition = 20;
      }

      pdf.setFontSize(12);
      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(255, 255, 255); // White text for dark background
      const tableTitleText = this.convertTurkishChars(table.title);
      pdf.text(tableTitleText, 105, yPosition, { align: 'center' });
      yPosition += 10;

      const tableHeaders = table.columns.map(col => this.convertTurkishChars(col.header));
      const tableBody = table.data.map(row => 
        table.columns.map(col => {
          const value = row[col.dataKey];
          const stringValue = typeof value === 'number' ? value.toFixed(2) : String(value);
          return this.convertTurkishChars(stringValue);
        })
      );

      const pageWidth = 210;
      const maxTableWidth = pageWidth - 40;
      const totalColumns = table.columns.length;
      const columnWidth = maxTableWidth / totalColumns;
      
      const columnStyles = table.columns.reduce((styles, col, index) => {
        styles[index] = {
          halign: 'center',
          cellWidth: columnWidth
        };
        return styles;
      }, {} as any);
      
      // Ensure all columns are centered
      table.columns.forEach((col, index) => {
        if (!columnStyles[index]) {
          columnStyles[index] = { halign: 'center', cellWidth: columnWidth };
        } else {
          columnStyles[index].halign = 'center';
        }
      });

      autoTable.default(pdf, {
        startY: yPosition,
        head: [tableHeaders],
        body: tableBody,
        theme: 'grid',
        headStyles: {
          fillColor: [108, 122, 137],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'center'
        },
        bodyStyles: {
          fontSize: 8,
          cellPadding: 2,
          halign: 'center',
          fillColor: [60, 60, 60], // Dark gray background for dark theme
          textColor: [255, 255, 255] // White text for dark background
        },
        columnStyles: columnStyles,
        margin: { left: 20, right: 20 },
        tableWidth: maxTableWidth,
        pageBreak: 'auto',
        rowPageBreak: 'avoid'
      });

      yPosition = (pdf as any).lastAutoTable.finalY + 15;
    }
    
    return yPosition;
  }

  // Helper method to convert Turkish characters for PDF compatibility
  private convertTurkishChars(text: string): string {
    return text.replace(/[ğĞıİöÖüÜşŞçÇ]/g, (char) => {
      const map: { [key: string]: string } = {
        'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I',
        'ö': 'o', 'Ö': 'O', 'ü': 'u', 'Ü': 'U',
        'ş': 's', 'Ş': 'S', 'ç': 'c', 'Ç': 'C'
      };
      return map[char] || char;
    });
  }

  // Helper method to add footer to all pages (background already drawn on each page)
  private addFooterToAllPages(pdf: any): void {
    const totalPages = pdf.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      pdf.setPage(i);
      
      pdf.setFontSize(8);
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(255, 255, 255); // White text for dark background
      const pageText = this.convertTurkishChars(`Page ${i} of ${totalPages}`);
      pdf.text(pageText, 20, 290, { align: 'left' });
      
      pdf.setDrawColor(108, 122, 137);
      pdf.setLineWidth(0.5);
      pdf.line(20, 285, 190, 285);
    }
  }
}

