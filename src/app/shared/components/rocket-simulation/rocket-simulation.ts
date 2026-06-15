import {
  Component,
  Input,
  OnInit,
  OnDestroy,
  OnChanges,
  ElementRef,
  ViewChild,
  AfterViewInit,
  HostListener,
  inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import p5 from 'p5';
import { UnitSystemService } from '../../services/unit-system.service';
import { embedAssetUrl } from '../../../core/embed-asset-base';

export interface SimulationData {
  time: number[];
  velocity: number[];
  altitude: number[];
  distance: number[];
  acceleration: number[];
}

export interface RocketParams {
  m_empty: number;
  m_fuel: number;
  T_max: number;
  Cd: number;
  d: number;
  burn_time: number;
  theta0_deg: number;
  theta_end_deg: number;
  t_pitch_start: number;
  use_mach_cd: boolean;
  body_length: number;
}

@Component({
  selector: 'app-rocket-simulation',
  templateUrl: './rocket-simulation.html',
  styleUrls: ['./rocket-simulation.css'],
  imports: [CommonModule, FormsModule],
  standalone: true
})
export class RocketSimulationComponent implements OnInit, OnDestroy, OnChanges, AfterViewInit {
  private readonly unitSystem = inject(UnitSystemService);
  private unitSystemSub?: Subscription;

  @ViewChild('simulationCanvas', { static: true }) canvasRef!: ElementRef;
  @Input() simulationData: SimulationData | null = null;
  @Input() rocketParams: RocketParams | null = null;
  @Input() isSimulated: boolean = false;
  /** When false, hide title/subtitle (e.g. parent shows "2-D Simulation") */
  @Input() showHeader: boolean = true;

  /** Safe burn duration for visuals when parent omits rocketParams */
  private get burnTimeRef(): number {
    return this.rocketParams?.burn_time ?? 0;
  }

  private p5Instance!: p5;
  private animationId: number = 0;
  
  // Simulation state
  currentTimeIndex: number = 0;
  isPlaying: boolean = false;
  playbackSpeed: number = 1.0;
  /** Oynatma hızı seçenekleri (dropdown) */
  readonly playbackSpeedOptions: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  maxTimeIndex: number = 0;
  
  // Time control for frame rate independent playback
  private lastUpdateTime: number = 0;
  private targetFPS: number = 60;
  private frameInterval: number = 1000 / this.targetFPS;
  private simulationStartTime: number = 0;
  
  // Interpolation for smooth animation
  private interpolatedTimeIndex: number = 0;
  
  // Visual elements
  private rocketPosition: { x: number, y: number } = { x: 0, y: 0 };
  private rocketAngle: number = 0;
  private trailPoints: { x: number, y: number, time: number }[] = [];
  private maxTrailLength: number = 200;
  
  /**
   * Referans çizim alanı (geniş ekranda). Genişlik REF_W; yükseklik 800×452 tabanına göre
   * boyuna ferah (~%38) — irtifa alanı ve telemetri için.
   */
  private static readonly REF_CANVAS_W = 1080;
  private static readonly REF_CANVAS_H = Math.round((452 * 1080 * 1.38) / 800);
  private static readonly REF_BOTTOM_MARGIN = 88;
  /** Grafik üst sınarı; "Altitude" başlığı ve ok için boşluk */
  private static readonly REF_CHART_TOP = 58;

  // Canvas dimensions (extra height reserves space below x-axis for telemetry strip)
  private canvasWidth: number = RocketSimulationComponent.REF_CANVAS_W;
  private canvasHeight: number = RocketSimulationComponent.REF_CANVAS_H;
  /** Pixels reserved below plot for x-axis ticks, title, and horizontal HUD */
  private bottomMargin: number = RocketSimulationComponent.REF_BOTTOM_MARGIN;
  private chartTop: number = RocketSimulationComponent.REF_CHART_TOP;
  private groundY: number = 0;
  private scaleX: number = 1;
  private scaleY: number = 1;
  
  // Colors and styling - Updated to match page theme
  private backgroundColor: string = '#1a1a1a';
  private groundColor: string = '#2d2d2d';
  private rocketColor: string = '#ff6b35';
  private trailColor: string = '#4ade80';
  private gridColor: string = '#404040';
  private textColor: string = '#ffffff';
  
  // New visual elements
  private rocketImage: p5.Image | null = null;
  private stars: { x: number, y: number, brightness: number }[] = [];
  private trajectoryAnimationProgress: number = 0;
  private atmosphereLayers: { y: number, color: string, alpha: number }[] = [];

  private canvasResizeObserver?: ResizeObserver;
  private layoutResizeRafPending = false;

  ngOnInit(): void {
    this.calculateScales();
    this.unitSystemSub = this.unitSystem.currentUnitSystem$.subscribe(() => {
      if (this.p5Instance) {
        this.drawFrame(this.p5Instance);
      }
    });
  }

  /** Simülasyon verisi MKS (m, m/s); görünüm seçili birime */
  private formatTelemetryLengthMeters(m: number): string {
    const u = this.unitSystem.getCurrentUnitSystem();
    const v = this.unitSystem.convertLengthFromMKS(m, u);
    const sym = this.unitSystem.getUnitSystemInfo(u).lengthSymbol;
    const digits = u === 'MKS' ? 1 : u === 'IPS' ? 1 : 0;
    return `${v.toFixed(digits)} ${sym}`;
  }

  private formatTelemetryVelocityMps(ms: number): string {
    const u = this.unitSystem.getCurrentUnitSystem();
    const v = this.unitSystem.convertVelocityFromMKS(ms, u);
    const sym = this.unitSystem.getUnitSystemInfo(u).velocitySymbol;
    const digits = u === 'MKS' ? 1 : u === 'IPS' ? 1 : 0;
    return `${v.toFixed(digits)} ${sym}`;
  }

  /** Eksen tikleri için kısa sayı (MKS: m, MMGS: mm, …) */
  private formatAxisLengthMeters(m: number): string {
    const u = this.unitSystem.getCurrentUnitSystem();
    const v = this.unitSystem.convertLengthFromMKS(m, u);
    const abs = Math.abs(v);
    if (abs >= 10000) return Math.round(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (abs >= 1000) return Math.round(v).toString();
    if (u === 'MKS' || u === 'IPS') return v.toFixed(1);
    return Math.round(v).toString();
  }

  ngAfterViewInit(): void {
    // Always initialize simulation, even without data
    setTimeout(() => {
      this.initializeSimulation();
    }, 100);
  }

  ngOnDestroy(): void {
    this.canvasResizeObserver?.disconnect();
    this.canvasResizeObserver = undefined;
    this.unitSystemSub?.unsubscribe();
    if (this.p5Instance) {
      this.p5Instance.remove();
    }
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.scheduleLayoutResize();
  }

  ngOnChanges(): void {
    if (!this.simulationData?.time?.length) {
      this.maxTimeIndex = 0;
      if (this.p5Instance) {
        this.reset();
        setTimeout(() => this.drawFrame(this.p5Instance), 50);
      }
      return;
    }
    if (this.isSimulated && this.simulationData && this.p5Instance) {
      this.calculateScales();
      this.reset();
      setTimeout(() => {
        this.drawFrame(this.p5Instance);
        this.scheduleLayoutResize();
      }, 50);
    }
  }

  private calculateScales(): void {
    this.groundY = this.canvasHeight - this.bottomMargin;

    if (!this.simulationData?.time?.length) {
      this.maxTimeIndex = 0;
      return;
    }

    const maxDistance = Math.max(...this.simulationData.distance);
    const maxAltitude = Math.max(...this.simulationData.altitude);

    const paddingX = maxDistance * 0.1;
    const paddingY = maxAltitude * 0.1;

    const plotWidth = Math.max(40, this.canvasWidth - 100);
    this.scaleX = plotWidth / (maxDistance + paddingX);
    this.scaleY = (this.groundY - this.chartTop) / (maxAltitude + paddingY);

    this.maxTimeIndex = this.simulationData.time.length - 1;
  }

  /** X ekseni altı yazılar büyüdükçe telemetriye yer kalsın */
  private getGroundToStripGapPx(): number {
    return Math.max(
      46,
      Math.round((48 * this.canvasHeight) / RocketSimulationComponent.REF_CANVAS_H)
    );
  }

  /** X ekseni altındaki mesafe tik yazıları */
  private getXAxisTickLabelTextSize(): number {
    return Math.max(13, Math.min(19, Math.round((15 * this.canvasHeight) / 500)));
  }

  /** X ekseni altındaki "Distance (…)" başlığı */
  private getXAxisDistanceTitleTextSize(): number {
    return Math.max(14, Math.min(21, Math.round((17 * this.canvasHeight) / 480)));
  }

  /** Y ekseni solundaki irtifa tik yazıları (x mesafe tikleriyle aynı ölçek) */
  private getYAxisTickLabelTextSize(): number {
    return this.getXAxisTickLabelTextSize();
  }

  /** Sol üst "Altitude (…)" başlığı — Distance başlığıyla uyumlu, taşmayı azaltır */
  private getYAxisAltitudeTitleTextSize(): number {
    return Math.max(13, Math.min(20, Math.round((16 * this.canvasHeight) / 500)));
  }

  /** Altitude başlığı baseline — üst marjda, okun üstünde kalır */
  private getAltitudeAxisTitleBaselineY(): number {
    return Math.max(12, Math.min(30, this.chartTop - 22));
  }

  /** Sol üst başlık X (biraz sağa; dar canvas’ta taşmayı azaltır) */
  private getAltitudeAxisTitleAnchorX(): number {
    return Math.min(36, Math.max(18, Math.round(this.canvasWidth * 0.028)));
  }

  /** Telemetri şeridi için ayrılan minimum yükseklik (telefonda iki satır sığsın) */
  private getMinTelemetryStripHeightPx(): number {
    const base = this.canvasWidth < 520 ? 50 : 38;
    return Math.max(
      base,
      Math.round((48 * this.canvasHeight) / RocketSimulationComponent.REF_CANVAS_H)
    );
  }

  private syncDerivedLayoutFromWidth(): void {
    const refH = RocketSimulationComponent.REF_CANVAS_H;
    this.canvasHeight = Math.round(
      (this.canvasWidth * RocketSimulationComponent.REF_CANVAS_H) / RocketSimulationComponent.REF_CANVAS_W
    );
    this.clampCanvasToTrajectoryViewport();
    const proportionalBottom = Math.round(
      (this.canvasHeight * RocketSimulationComponent.REF_BOTTOM_MARGIN) / refH
    );
    const gap = this.getGroundToStripGapPx();
    const minStrip = this.getMinTelemetryStripHeightPx();
    this.bottomMargin = Math.max(proportionalBottom, gap + minStrip);
    this.bottomMargin = Math.min(this.bottomMargin, Math.floor(this.canvasHeight * 0.46));
    this.chartTop = Math.round(
      (this.canvasHeight * RocketSimulationComponent.REF_CHART_TOP) / RocketSimulationComponent.REF_CANVAS_H
    );
    this.groundY = this.canvasHeight - this.bottomMargin;
  }

  /**
   * Yörünge modali içindeyken: canvas yalnızca genişliğe göre büyüdüğünde masaüstünde taşar.
   * Görünür yükseklik + genişlik sınırına göre oranı koruyarak küçültür.
   */
  private clampCanvasToTrajectoryViewport(): void {
    if (!this.canvasRef?.nativeElement?.closest('.trajectory-simulation-embed')) {
      return;
    }
    const vvH = typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : 800;
    const vvW = typeof window !== 'undefined' ? window.visualViewport?.width ?? window.innerWidth : 1200;
    const refW = RocketSimulationComponent.REF_CANVAS_W;
    const refH = RocketSimulationComponent.REF_CANVAS_H;

    /* 2D trajectory modalı CD ile aynı ~600px; canvas taşmasın */
    let maxH = Math.floor(vvH * 0.42);
    const maxW = Math.max(200, Math.min(560, vvW - 32));

    const modal =
      typeof document !== 'undefined'
        ? (this.canvasRef?.nativeElement?.closest('#trajectoryAnalysisModal, #trajectory2dSimulationModal') as
            | HTMLElement
            | null) ?? null
        : null;
    if (modal && window.getComputedStyle(modal).display !== 'none') {
      const body = modal.querySelector('.fin-modal-body') as HTMLElement | null;
      if (body && body.clientHeight > 0) {
        maxH = Math.min(maxH, Math.max(160, body.clientHeight - 72));
      }
    }

    if (this.canvasWidth > maxW) {
      this.canvasWidth = maxW;
      this.canvasHeight = Math.round((this.canvasWidth * refH) / refW);
    }
    if (this.canvasHeight > maxH) {
      this.canvasHeight = maxH;
      this.canvasWidth = Math.max(200, Math.round((this.canvasHeight * refW) / refH));
    }
  }

  /** Konteyner genişliğine göre canvas genişliği (modal / mobil) */
  private ensureCanvasFitsContainer(): void {
    const parent = this.canvasRef.nativeElement.parentElement as HTMLElement | undefined;
    if (!parent) return;
    const w = Math.floor(parent.getBoundingClientRect().width);
    if (w < 48) return;
    const newW = Math.min(
      RocketSimulationComponent.REF_CANVAS_W,
      Math.max(200, w - 8)
    );
    this.canvasWidth = newW;
    this.syncDerivedLayoutFromWidth();
  }

  private layoutResizeFromContainer(): void {
    if (!this.p5Instance || !this.canvasRef?.nativeElement?.parentElement) return;
    const parent = this.canvasRef.nativeElement.parentElement as HTMLElement;
    const w = Math.floor(parent.getBoundingClientRect().width);
    if (w < 48) return;
    const newW = Math.min(
      RocketSimulationComponent.REF_CANVAS_W,
      Math.max(200, w - 8)
    );
    const prevW = this.canvasWidth;
    const prevH = this.canvasHeight;
    this.canvasWidth = newW;
    this.syncDerivedLayoutFromWidth();
    if (prevW === this.canvasWidth && prevH === this.canvasHeight) return;
    this.calculateScales();
    this.p5Instance.resizeCanvas(this.canvasWidth, this.canvasHeight);
    this.initializeStars(this.p5Instance);
    this.initializeAtmosphereLayers();
    this.drawBackground(this.p5Instance);
    this.drawFrame(this.p5Instance);
  }

  private scheduleLayoutResize(): void {
    if (this.layoutResizeRafPending) return;
    this.layoutResizeRafPending = true;
    requestAnimationFrame(() => {
      this.layoutResizeRafPending = false;
      this.layoutResizeFromContainer();
    });
  }

  private initializeSimulation(): void {
    if (!this.canvasRef?.nativeElement) {
      console.log('Canvas ref not available');
      return;
    }
    
    // Initialize simulation
    
    const sketch = (p: p5) => {
      this.p5Instance = p;
      
      p.setup = async () => {
        this.ensureCanvasFitsContainer();
        const canvas = p.createCanvas(this.canvasWidth, this.canvasHeight);
        canvas.parent(this.canvasRef.nativeElement);
        p.background(this.backgroundColor);
        
        // Load rocket image in setup (P5.js 2.0 compatible)
        try {
          this.rocketImage = await p.loadImage(embedAssetUrl('assets/rocket.png'));
        } catch (error) {
          console.log('Failed to load rocket image:', error);
          this.rocketImage = null;
        }
        
        // Initialize visual elements
        this.initializeStars(p);
        this.initializeAtmosphereLayers();
        
        this.drawBackground(p);
        this.updateRocketPosition();
        this.drawFrame(p); // Draw initial frame

        const host = this.canvasRef.nativeElement.parentElement;
        if (typeof ResizeObserver !== 'undefined' && host && !this.canvasResizeObserver) {
          this.canvasResizeObserver = new ResizeObserver(() => this.scheduleLayoutResize());
          this.canvasResizeObserver.observe(host);
        }
        requestAnimationFrame(() => this.layoutResizeFromContainer());
      };

      p.draw = () => {
        const currentTime = p.millis();
        
        if (this.isPlaying && this.currentTimeIndex < this.maxTimeIndex) {
          // Always update for smooth interpolation, regardless of frame interval
          // Calculate elapsed simulation time based on playback speed
          const elapsedRealTime = (currentTime - this.simulationStartTime) / 1000; // Convert to seconds
          const simulationTime = elapsedRealTime * this.playbackSpeed;
          
          // Convert simulation time to time index
          if (this.simulationData && this.simulationData.time.length > 0) {
            // Find the appropriate time index for the current simulation time
            let newTimeIndex = 0;
            
            // Use binary search for better performance
            let left = 0;
            let right = this.simulationData.time.length - 1;
            
            while (left <= right) {
              const mid = Math.floor((left + right) / 2);
              if (this.simulationData.time[mid] <= simulationTime) {
                newTimeIndex = mid;
                left = mid + 1;
              } else {
                right = mid - 1;
              }
            }
            
            this.currentTimeIndex = Math.min(newTimeIndex, this.maxTimeIndex);
            
            // Calculate interpolated time index for smooth animation
            if (this.currentTimeIndex < this.maxTimeIndex) {
              const currentTimeValue = this.simulationData.time[this.currentTimeIndex];
              const nextTimeValue = this.simulationData.time[this.currentTimeIndex + 1];
              
              if (nextTimeValue > currentTimeValue) {
                const interpolationFactor = (simulationTime - currentTimeValue) / (nextTimeValue - currentTimeValue);
                this.interpolatedTimeIndex = this.currentTimeIndex + interpolationFactor;
              } else {
                this.interpolatedTimeIndex = this.currentTimeIndex;
              }
            } else {
              this.interpolatedTimeIndex = this.currentTimeIndex;
            }
            
            // Check if simulation is complete
            if (this.currentTimeIndex >= this.maxTimeIndex) {
              this.currentTimeIndex = this.maxTimeIndex;
              this.interpolatedTimeIndex = this.maxTimeIndex;
              this.isPlaying = false;
            }
          }
          
          this.updateRocketPosition();
          this.lastUpdateTime = currentTime;
        }
        
        this.drawFrame(p);
      };
    };

    // p5 sketch verifier treats the last document <script> as the sketch; with Angular
    // that is the app bundle and acorn throws. Instance sketches do not need this check.
    (p5 as unknown as { disableSketchChecker?: boolean }).disableSketchChecker = true;
    this.p5Instance = new p5(sketch);
  }

  private initializeStars(p: p5): void {
    this.stars = [];
    // More stars for a richer night sky
    for (let i = 0; i < 200; i++) {
      this.stars.push({
        x: p.random(0, this.canvasWidth),
        y: p.random(0, this.canvasHeight * 0.7), // More stars in upper atmosphere
        brightness: p.random(0.2, 1.0) // Wider brightness range
      });
    }
  }

  private initializeAtmosphereLayers(): void {
    this.atmosphereLayers = [
      { y: this.canvasHeight * 0.8, color: '#404040', alpha: 0.08 }, // Lower atmosphere
      { y: this.canvasHeight * 0.6, color: '#353535', alpha: 0.1 }, // Mid atmosphere
      { y: this.canvasHeight * 0.4, color: '#2d2d2d', alpha: 0.12 }, // Upper atmosphere
      { y: this.canvasHeight * 0.2, color: '#252525', alpha: 0.15 }, // High atmosphere
      { y: 0, color: '#1a1a1a', alpha: 0.18 } // Space
    ];
  }


  private drawBackground(p: p5): void {
    // Sky gradient background
    this.drawSkyGradient(p);
    
    // Draw stars
    this.drawStars(p);
    
    // Draw atmosphere layers
    this.drawAtmosphereLayers(p);
    
    // Grid lines (subtle and theme-matching)
    p.stroke(this.gridColor);
    p.strokeWeight(0.5);
    p.stroke(232, 232, 232, 20); // Original opacity
    
    // Vertical grid lines
    for (let i = 0; i <= 10; i++) {
      const x = (this.canvasWidth / 10) * i;
      p.line(x, 0, x, this.canvasHeight);
    }
    
    // Horizontal grid lines
    for (let i = 0; i <= 8; i++) {
      const y = (this.canvasHeight / 8) * i;
      p.line(0, y, this.canvasWidth, y);
    }
    
    // Ground line - original style
    p.stroke(this.groundColor);
    p.strokeWeight(3);
    p.line(0, this.groundY, this.canvasWidth, this.groundY);
    
    // Draw coordinate axes AFTER ground line so they are visible
    this.drawAxes(p);
    
    // Draw scale labels
    this.drawScaleLabels(p);
  }

  private drawSkyGradient(p: p5): void {
    // Create gradient that matches page theme with subtle atmospheric layers
    for (let i = 0; i <= this.canvasHeight; i++) {
      const inter = p.map(i, 0, this.canvasHeight, 0, 1);
      
      // Deep space (very dark gray matching page theme)
      const spaceColor = p.color(15, 15, 15);
      // Upper atmosphere (dark gray with subtle blue tint)
      const upperAtmosphereColor = p.color(25, 25, 30);
      // Mid atmosphere (medium gray)
      const midAtmosphereColor = p.color(35, 35, 40);
      // Lower atmosphere (lighter gray)
      const lowerAtmosphereColor = p.color(45, 45, 50);
      // Near horizon (page background color with subtle gradient)
      const horizonColor = p.color(26, 26, 26);
      
      let c: p5.Color;
      if (inter < 0.3) {
        // Space to upper atmosphere
        c = p.lerpColor(spaceColor, upperAtmosphereColor, inter * 3.33);
      } else if (inter < 0.6) {
        // Upper to mid atmosphere
        c = p.lerpColor(upperAtmosphereColor, midAtmosphereColor, (inter - 0.3) * 3.33);
      } else if (inter < 0.85) {
        // Mid to lower atmosphere
        c = p.lerpColor(midAtmosphereColor, lowerAtmosphereColor, (inter - 0.6) * 4);
      } else {
        // Lower atmosphere to horizon
        c = p.lerpColor(lowerAtmosphereColor, horizonColor, (inter - 0.85) * 6.67);
      }
      
      p.stroke(c);
      p.line(0, i, this.canvasWidth, i);
    }
  }

  private drawStars(p: p5): void {
    p.noStroke();
    
    for (const star of this.stars) {
      // Subtle star sizes matching page theme
      const starSize = star.brightness > 0.8 ? 1.5 : star.brightness > 0.5 ? 1 : 0.5;
      
      // Subtle star glow effect with muted colors
      p.fill(200, 200, 200, star.brightness * 40);
      p.ellipse(star.x, star.y, starSize * 2, starSize * 2);
      
      // Star core with muted white
      p.fill(220, 220, 220, star.brightness * 120);
      p.ellipse(star.x, star.y, starSize, starSize);
      
      // Reduced twinkling effect
      if (star.brightness > 0.8 && p.random() < 0.01) {
        p.fill(240, 240, 240, star.brightness * 80);
        p.ellipse(star.x, star.y, starSize * 1.5, starSize * 1.5);
      }
    }
  }

  private drawAtmosphereLayers(p: p5): void {
    for (const layer of this.atmosphereLayers) {
      p.fill(p.color(layer.color + Math.floor(layer.alpha * 255).toString(16).padStart(2, '0')));
      p.noStroke();
      p.rect(0, layer.y, this.canvasWidth, this.canvasHeight - layer.y);
    }
  }


  private drawAxes(p: p5): void {
    // X-axis (horizontal) - made more visible than ground line
    p.stroke('#FFFFFF'); // Pure white to stand out from ground line
    p.strokeWeight(3); // Same weight as ground line but different color
    p.line(50, this.groundY, this.canvasWidth - 20, this.groundY);
    
    // Y-axis (vertical) — üst uç grafik alanı (chartTop) ile hizalı
    p.stroke('#E8E8E8');
    p.strokeWeight(2);
    p.line(50, this.groundY, 50, this.chartTop);
    
    // Arrow heads - X-axis arrow in white, Y-axis arrow in original color
    p.fill('#FFFFFF'); // White for X-axis arrow
    p.noStroke();
    p.triangle(this.canvasWidth - 20, this.groundY, this.canvasWidth - 30, this.groundY - 5, this.canvasWidth - 30, this.groundY + 5);
    
    p.fill('#E8E8E8'); // Y ekseni oku: üstte chartTop
    p.triangle(50, this.chartTop, 45, this.chartTop + 10, 55, this.chartTop + 10);
    
    const lenSym = this.unitSystem.getUnitSystemInfo().lengthSymbol;
    p.fill('#FFFFFF');
    p.textSize(this.getXAxisDistanceTitleTextSize());
    p.textAlign(p.CENTER, p.BASELINE);
    p.text(`Distance (${lenSym})`, this.canvasWidth / 2, this.groundY + 46);
    // "Altitude" başlığı drawFrame içinde roket/yörünge üstüne tekrar çiziliyor (drawAltitudeTitleOverlay)
  }

  /** Yörünge ve roketten sonra — Altitude başlığı her zaman görünsün */
  private drawAltitudeTitleOverlay(p: p5): void {
    const lenSym = this.unitSystem.getUnitSystemInfo().lengthSymbol;
    p.fill('#E8E8E8');
    p.noStroke();
    p.textSize(this.getYAxisAltitudeTitleTextSize());
    p.textAlign(p.LEFT, p.BASELINE);
    p.text(`Altitude (${lenSym})`, this.getAltitudeAxisTitleAnchorX(), this.getAltitudeAxisTitleBaselineY());
  }

  private drawScaleLabels(p: p5): void {
    if (!this.simulationData || this.simulationData.time.length === 0) return;
    
    const maxDistance = Math.max(...this.simulationData.distance);
    const maxAltitude = Math.max(...this.simulationData.altitude);
    
    p.fill('#CCCCCC');
    p.textAlign(p.CENTER, p.BASELINE);
    p.textSize(this.getXAxisTickLabelTextSize());
    const distTickBaselineY = this.groundY + 28;

    // Distance scale labels (MKS m → seçili birim)
    for (let i = 0; i <= 5; i++) {
      const distance = (maxDistance / 5) * i;
      const x = 50 + (distance * this.scaleX);
      if (x >= 50 && x <= this.canvasWidth - 20) {
        p.text(this.formatAxisLengthMeters(distance), x, distTickBaselineY);
        // Vertical tick marks - original style
        p.stroke('#CCCCCC');
        p.strokeWeight(1);
        p.line(x, this.groundY, x, this.groundY + 5);
      }
    }

    // Altitude scale labels — RIGHT hizalı, grafik üstü (chartTop) altında kalsın
    p.textSize(this.getYAxisTickLabelTextSize());
    p.textAlign(p.RIGHT, p.BASELINE);
    const altLabelX = 46;
    const altLabelMinY = this.chartTop + 4;
    for (let i = 0; i <= 5; i++) {
      const altitude = (maxAltitude / 5) * i;
      const y = this.groundY - (altitude * this.scaleY);
      if (y >= altLabelMinY && y <= this.groundY) {
        p.text(this.formatAxisLengthMeters(altitude), altLabelX, y + 3);
        p.stroke('#CCCCCC');
        p.strokeWeight(1);
        p.line(45, y, 50, y);
      }
    }
  }

  private updateRocketPosition(): void {
    if (!this.simulationData || this.simulationData.time.length === 0) return;
    
    // Use interpolated time index for smooth animation
    const timeIndex = this.isPlaying ? this.interpolatedTimeIndex : this.currentTimeIndex;
    
    // Ensure time index is within bounds
    const clampedTimeIndex = Math.max(0, Math.min(timeIndex, this.simulationData.time.length - 1));
    const timeIndexFloor = Math.floor(clampedTimeIndex);
    const timeIndexCeil = Math.min(timeIndexFloor + 1, this.simulationData.time.length - 1);
    const interpolationFactor = clampedTimeIndex - timeIndexFloor;
    
    // Additional bounds checking for array access
    if (timeIndexFloor < 0 || timeIndexFloor >= this.simulationData.distance.length) return;
    if (timeIndexCeil < 0 || timeIndexCeil >= this.simulationData.distance.length) return;
    
    // Interpolate position for smooth animation
    const distance1 = this.simulationData.distance[timeIndexFloor];
    const distance2 = this.simulationData.distance[timeIndexCeil];
    const altitude1 = this.simulationData.altitude[timeIndexFloor];
    const altitude2 = this.simulationData.altitude[timeIndexCeil];
    
    const distance = distance1 + (distance2 - distance1) * interpolationFactor;
    const altitude = altitude1 + (altitude2 - altitude1) * interpolationFactor;
    
    // Convert to canvas coordinates
    this.rocketPosition.x = 50 + distance * this.scaleX;
    this.rocketPosition.y = this.groundY - altitude * this.scaleY - 20; // Move rocket up by 20 pixels (reduced from 40)
    
    // Rocket angle calculation based on burn time
    if (clampedTimeIndex > 0) {
      const currentTime = this.simulationData.time[timeIndexFloor] + (this.simulationData.time[timeIndexCeil] - this.simulationData.time[timeIndexFloor]) * interpolationFactor;
      
      // During burn time, keep rocket vertical (angle = 0)
      if (currentTime <= this.burnTimeRef) {
        this.rocketAngle = 0; // Keep vertical during burn
      } else {
        // After burn time, calculate angle based on trajectory
        let targetAngle = 0;
        
        if (this.simulationData.velocity && this.simulationData.velocity.length > timeIndexFloor) {
          // Calculate angle from velocity components if available
          const velocity = this.simulationData.velocity[timeIndexFloor];
          
          // Use multiple time points for smoother angle calculation
          const lookbackPoints = Math.min(3, timeIndexFloor);
          let avgDx = 0;
          let avgDy = 0;
          let validPoints = 0;
          
          for (let i = 0; i < lookbackPoints; i++) {
            const idx = timeIndexFloor - i;
            if (idx > 0 && idx < this.simulationData.distance.length) {
              const dx = this.simulationData.distance[idx] - this.simulationData.distance[idx - 1];
              const dy = this.simulationData.altitude[idx] - this.simulationData.altitude[idx - 1];
              
              // Only use points with significant movement to avoid noise
              if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
                avgDx += dx;
                avgDy += dy;
                validPoints++;
              }
            }
          }
          
          if (validPoints > 0) {
            avgDx /= validPoints;
            avgDy /= validPoints;
            
            // Calculate angle with numerical stability checks
            if (Math.abs(avgDx) > 1e-10 || Math.abs(avgDy) > 1e-10) {
              targetAngle = Math.atan2(avgDx, avgDy);
            }
          }
        } else {
          // Fallback to position-based calculation
          if (timeIndexFloor > 0 && timeIndexFloor < this.simulationData.distance.length) {
            const prevDistance = this.simulationData.distance[timeIndexFloor - 1];
            const prevAltitude = this.simulationData.altitude[timeIndexFloor - 1];
            
            const dx = distance - prevDistance;
            const dy = altitude - prevAltitude;
            
            // Only update angle if there's significant movement
            if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
              targetAngle = Math.atan2(dx, dy);
            }
          }
        }
        
        // Smooth transition from vertical to calculated angle after burn
        const timeAfterBurn = currentTime - this.burnTimeRef;
        const transitionTime = 2.0; // 2 seconds transition period
        
        if (timeAfterBurn < transitionTime) {
          // Gradual transition from vertical (0) to calculated angle
          const transitionProgress = Math.min(1.0, timeAfterBurn / transitionTime);
          targetAngle = targetAngle * transitionProgress;
        }
        
        // Advanced smoothing with adaptive factor based on angular velocity
        const angularVelocity = Math.abs(targetAngle - this.rocketAngle);
        const adaptiveSmoothingFactor = Math.min(0.3, Math.max(0.05, 0.1 + angularVelocity * 0.1));
        
        // Apply smoothing with angle wrapping
        const angleDiff = this.normalizeAngle(targetAngle - this.rocketAngle);
        this.rocketAngle = this.normalizeAngle(this.rocketAngle + angleDiff * adaptiveSmoothingFactor);
      }
      
    } else {
      // Initial launch angle - rocket starts vertically (pointing up)
      this.rocketAngle = 0;
    }
    
    // Add to trail
    this.trailPoints.push({
      x: this.rocketPosition.x,
      y: this.rocketPosition.y,
      time: this.simulationData.time[timeIndexFloor]
    });
    
    // Limit trail length
    if (this.trailPoints.length > this.maxTrailLength) {
      this.trailPoints.shift();
    }
  }

  // Helper function to normalize angles to [-π, π]
  private normalizeAngle(angle: number): number {
    while (angle > Math.PI) angle -= 2 * Math.PI;
    while (angle < -Math.PI) angle += 2 * Math.PI;
    return angle;
  }

  private drawFrame(p: p5): void {
    // Clear canvas
    p.background(this.backgroundColor);
    
    // Draw background elements
    this.drawBackground(p);
    
    // Draw trajectory trail
    this.drawTrail(p);
    
    // Draw rocket
    this.drawRocket(p);

    this.drawAltitudeTitleOverlay(p);
    
    // Telemetry strip below x-axis (draw last so it stays on top)
    this.drawInfoPanel(p);
    
    // Always draw test elements if no simulation data
    if (!this.simulationData || this.simulationData.time.length === 0) {
      this.drawTestElements(p);
    }
  }

  private drawTrail(p: p5): void {
    // Draw complete trajectory if we have simulation data
    if (this.simulationData && this.simulationData.time.length > 1) {
      this.drawCompleteTrajectory(p);
    }
    
    // Removed the trailing line that follows the rocket
    // Only the complete trajectory is shown now
  }

  private drawCompleteTrajectory(p: p5): void {
    if (!this.simulationData || this.simulationData.time.length < 2) return;
    
    // Animate trajectory drawing
    this.trajectoryAnimationProgress += 0.02;
    if (this.trajectoryAnimationProgress > 1) {
      this.trajectoryAnimationProgress = 1;
    }
    
    const maxDrawIndex = Math.floor(this.simulationData.time.length * this.trajectoryAnimationProgress);
    
    // Draw trajectory with thin dashed lines
    p.noFill();
    
    // Powered flight phase with thin dashed line
    const burnTimeIndex = this.simulationData.time.findIndex(t => t >= this.burnTimeRef);
    if (burnTimeIndex > 0) {
      // Draw powered phase with thin dashed line
      this.drawDashedLine(p, 0, Math.min(burnTimeIndex, maxDrawIndex), 180, 100, 0, 160, 1.5);
    }
    
    // Ballistic flight phase with thin dashed line
    if (maxDrawIndex > burnTimeIndex) {
      // Draw ballistic phase with thin dashed line
      this.drawDashedLine(p, Math.max(0, burnTimeIndex), maxDrawIndex, 0, 120, 180, 160, 1.5);
    }
    
    // Draw enhanced trajectory points with glow effect
    for (let i = 0; i < maxDrawIndex; i += Math.max(1, Math.floor(this.simulationData.time.length / 25))) {
      const distance = this.simulationData.distance[i];
      const altitude = this.simulationData.altitude[i];
      const x = 50 + distance * this.scaleX;
      const y = this.groundY - altitude * this.scaleY - 20; // Move trajectory points up by 20px to match rocket center
      
      // Color based on flight phase with glow
      if (this.simulationData.time[i] <= this.burnTimeRef) {
        // Powered phase - dark orange glow
        p.fill(180, 100, 0, 100);
        p.noStroke();
        p.ellipse(x, y, 6, 6);
        p.fill(200, 120, 0, 200);
        p.ellipse(x, y, 3, 3);
      } else {
        // Ballistic phase - dark blue glow
        p.fill(0, 120, 180, 100);
        p.noStroke();
        p.ellipse(x, y, 6, 6);
        p.fill(0, 150, 200, 200);
        p.ellipse(x, y, 3, 3);
      }
    }
    
    // Draw enhanced launch point
    p.fill(180, 100, 0, 180);
    p.noStroke();
    p.ellipse(50, this.groundY - 20, 12, 12); // Move launch point up by 20px to match rocket center
    p.fill(200, 120, 0, 220);
    p.ellipse(50, this.groundY - 20, 8, 8);
    
    // Draw enhanced apogee point
    const maxAltitudeIndex = this.simulationData.altitude.indexOf(Math.max(...this.simulationData.altitude));
    if (maxAltitudeIndex >= 0) {
      const apogeeDistance = this.simulationData.distance[maxAltitudeIndex];
      const apogeeAltitude = this.simulationData.altitude[maxAltitudeIndex];
      const apogeeX = 50 + apogeeDistance * this.scaleX;
      const apogeeY = this.groundY - apogeeAltitude * this.scaleY - 20; // Move apogee point up by 20px to match rocket center
      
      // Apogee glow effect
      p.fill(150, 50, 100, 180); // Dark purple glow
      p.ellipse(apogeeX, apogeeY, 14, 14);
      p.fill(180, 80, 120, 220); // Darker purple core
      p.ellipse(apogeeX, apogeeY, 10, 10);
      
      // Enhanced apogee label with background
      p.fill(0, 0, 0, 150);
      p.noStroke();
      p.rect(apogeeX - 35, apogeeY - 25, 70, 20, 5);
      
      p.fill('#ffffff');
      p.textSize(12);
      p.textAlign(p.CENTER);
      p.text('APOGEE', apogeeX, apogeeY - 12);
    }
  }

  private drawDashedLine(p: p5, startIndex: number, endIndex: number, r: number, g: number, b: number, alpha: number, strokeWeight: number): void {
    const sim = this.simulationData;
    if (!sim) return;

    p.stroke(r, g, b, alpha);
    p.strokeWeight(strokeWeight);
    
    const dashLength = 8;
    const gapLength = 4;
    
    for (let i = startIndex; i < endIndex - 1; i++) {
      const distance1 = sim.distance[i];
      const altitude1 = sim.altitude[i];
      const x1 = 50 + distance1 * this.scaleX;
      const y1 = this.groundY - altitude1 * this.scaleY - 20; // Move trajectory line up by 20px to match rocket center
      
      const distance2 = sim.distance[i + 1];
      const altitude2 = sim.altitude[i + 1];
      const x2 = 50 + distance2 * this.scaleX;
      const y2 = this.groundY - altitude2 * this.scaleY - 20; // Move trajectory line up by 20px to match rocket center
      
      // Calculate line length
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lineLength = Math.sqrt(dx * dx + dy * dy);
      
      if (lineLength > 0) {
        // Calculate dash segments
        const dashCount = Math.floor(lineLength / (dashLength + gapLength));
        const normalizedDx = dx / lineLength;
        const normalizedDy = dy / lineLength;
        
        for (let j = 0; j < dashCount; j++) {
          const startRatio = j * (dashLength + gapLength) / lineLength;
          const endRatio = (j * (dashLength + gapLength) + dashLength) / lineLength;
          
          const startX = x1 + startRatio * dx;
          const startY = y1 + startRatio * dy;
          const endX = x1 + endRatio * dx;
          const endY = y1 + endRatio * dy;
          
          p.line(startX, startY, endX, endY);
        }
      }
    }
  }

  private drawTestDashedLine(p: p5, startIndex: number, endIndex: number, r: number, g: number, b: number, alpha: number, strokeWeight: number): void {
    p.stroke(r, g, b, alpha);
    p.strokeWeight(strokeWeight);
    
    const dashLength = 8;
    const gapLength = 4;
    
    for (let i = startIndex; i < endIndex - 1; i++) {
      // Calculate test trajectory points
      const t1 = i / 20;
      const t2 = (i + 1) / 20;
      
      const x1 = 50 + t1 * 200;
      const y1 = this.groundY - (t1 * 100 - t1 * t1 * 50) - 20; // Move test trajectory up by 20px to match rocket center
      
      const x2 = 50 + t2 * 200;
      const y2 = this.groundY - (t2 * 100 - t2 * t2 * 50) - 20; // Move test trajectory up by 20px to match rocket center
      
      // Calculate line length
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lineLength = Math.sqrt(dx * dx + dy * dy);
      
      if (lineLength > 0) {
        // Calculate dash segments
        const dashCount = Math.floor(lineLength / (dashLength + gapLength));
        
        for (let j = 0; j < dashCount; j++) {
          const startRatio = j * (dashLength + gapLength) / lineLength;
          const endRatio = (j * (dashLength + gapLength) + dashLength) / lineLength;
          
          const startX = x1 + startRatio * dx;
          const startY = y1 + startRatio * dy;
          const endX = x1 + endRatio * dx;
          const endY = y1 + endRatio * dy;
          
          p.line(startX, startY, endX, endY);
        }
      }
    }
  }

  private drawRocket(p: p5): void {
    if (!this.rocketPosition) return;
    
    p.push();
    p.translate(this.rocketPosition.x, this.rocketPosition.y);
    p.rotate(this.rocketAngle);
    
    // Draw rocket image if available, otherwise fallback to geometric rocket
    if (this.rocketImage && this.rocketImage.width > 0) {
      this.drawRocketImage(p);
    } else {
      this.drawGeometricRocket(p);
    }
    
    // Flame effect (if during burn)
    if (this.isDuringBurn()) {
      this.drawAdvancedFlame(p);
    }
    
    p.pop();
  }


  private drawRocketImage(p: p5): void {
    // Draw the actual rocket image
    if (!this.rocketImage || this.rocketImage.width === 0) {
      this.drawGeometricRocket(p);
      return;
    }
    
    p.imageMode(p.CENTER);
    
    // Main rocket image - smaller size
    p.tint(255, 255, 255, 255);
    p.image(this.rocketImage, 0, 0, 80, 100); // Reduced from 120x160 to 80x100
  }

  private drawGeometricRocket(p: p5): void {
    // Fallback geometric rocket - smaller size
    // Rocket body
    p.fill(this.rocketColor);
    p.noStroke();
    p.rect(-40, -50, 80, 100, 20); // Reduced from 120x160 to 80x100
    
    // Rocket nose
    p.triangle(-30, -50, 30, -50, 0, -80); // Adjusted for smaller size
    
    // Rocket fins
    p.fill('#666666');
    p.triangle(-40, 50, -50, 70, -40, 70); // Adjusted for smaller size
    p.triangle(40, 50, 50, 70, 40, 70); // Adjusted for smaller size
    
    // Rocket details
    p.fill('#ffffff');
    p.rect(-25, -30, 50, 8, 4); // Window - adjusted for smaller size
    p.rect(-20, 20, 40, 6, 3); // Detail line - adjusted for smaller size
  }

  isDuringBurn(): boolean {
    if (!this.simulationData || this.simulationData.time.length === 0) return false;
    
    // Ensure currentTimeIndex is within bounds
    const clampedTimeIndex = Math.max(0, Math.min(this.currentTimeIndex, this.simulationData.time.length - 1));
    const timeIndex = Math.floor(clampedTimeIndex);
    
    // Additional bounds checking for array access
    if (timeIndex < 0 || timeIndex >= this.simulationData.time.length) return false;
    
    const currentTime = this.simulationData.time[timeIndex];
    return currentTime <= this.burnTimeRef;
  }

  private drawAdvancedFlame(p: p5): void {
    // Advanced animated flame effect - smaller size to match smaller rocket
    const flameLength = 40 + Math.sin(p.millis() * 0.015) * 15; // Reduced from 60+20 to 40+15
    const flameWidth = 25 + Math.sin(p.millis() * 0.02) * 10; // Reduced from 40+15 to 25+10
    const flameOffsetX = -3; // Slightly adjusted for smaller rocket
    
    // Outer flame (blue) - starts very close to rocket bottom
    p.fill(0, 100, 255, 200);
    p.noStroke();
    p.triangle(flameOffsetX - flameWidth/2, 35, flameOffsetX + flameWidth/2, 35, flameOffsetX, 35 + flameLength); // Adjusted position for smaller rocket

    // Middle flame (orange)
    p.fill('#ff4500');
    p.triangle(flameOffsetX - flameWidth/2 + 3, 35, flameOffsetX + flameWidth/2 - 3, 35, flameOffsetX, 35 + flameLength * 0.8);

    // Inner flame (yellow)
    p.fill('#ffa500');
    p.triangle(flameOffsetX - flameWidth/2 + 6, 35, flameOffsetX + flameWidth/2 - 6, 35, flameOffsetX, 35 + flameLength * 0.6);

    // Core flame (white)
    p.fill('#ffff00');
    p.triangle(flameOffsetX - flameWidth/2 + 9, 35, flameOffsetX + flameWidth/2 - 9, 35, flameOffsetX, 35 + flameLength * 0.4);
  }

  private drawInfoPanel(p: p5): void {
    if (!this.simulationData?.time?.length) {
      return;
    }

    const clampedTimeIndex = Math.max(0, Math.min(this.currentTimeIndex, this.simulationData.time.length - 1));
    const timeIndex = Math.floor(clampedTimeIndex);
    if (timeIndex < 0 || timeIndex >= this.simulationData.time.length) {
      return;
    }

    const time = this.simulationData.time[timeIndex];
    const velocity = this.simulationData.velocity[timeIndex];
    const altitude = this.simulationData.altitude[timeIndex];
    const distance = this.simulationData.distance[timeIndex];
    const thrust = this.isDuringBurn();

    const stripTop = this.groundY + this.getGroundToStripGapPx();
    const stripH = Math.max(24, this.canvasHeight - stripTop);
    p.fill(0, 0, 0, 165);
    p.noStroke();
    p.rect(0, stripTop, this.canvasWidth, stripH);

    const segments: { text: string; accent: boolean }[] = [
      { text: `Time ${time.toFixed(1)} s`, accent: false },
      { text: `Velocity ${this.formatTelemetryVelocityMps(velocity)}`, accent: false },
      { text: `Altitude ${this.formatTelemetryLengthMeters(altitude)}`, accent: false },
      { text: `Distance ${this.formatTelemetryLengthMeters(distance)}`, accent: false },
      { text: thrust ? '● Thrust' : '● Coast', accent: true }
    ];

    p.textFont('Arial, sans-serif');
    const u = this.unitSystem.getCurrentUnitSystem();
    const narrow = u === 'MMGS' || u === 'CMGS' || u === 'IPS';
    const margin = 4;
    const usableW = Math.max(40, this.canvasWidth - 2 * margin);
    const colTooTight = usableW / segments.length < 52;
    /** Dar canvas: masaüstündeki tek satır sığmaz; telemetriyi iki satırda göster */
    const useTwoRows = this.canvasWidth < 560 || colTooTight;

    if (useTwoRows) {
      const row1 = segments.slice(0, 3);
      const row2 = segments.slice(3);
      const size = Math.max(8, Math.min(narrow ? 9 : 10, Math.floor(stripH / 5)));
      p.textSize(size);
      p.textAlign(p.CENTER, p.CENTER);
      const y1 = stripTop + stripH * 0.33;
      const y2 = stripTop + stripH * 0.72;
      const drawRow = (row: { text: string; accent: boolean }[], y: number) => {
        const n = row.length;
        for (let i = 0; i < n; i++) {
          const x = margin + ((i + 0.5) / n) * usableW;
          const seg = row[i];
          if (seg.accent) {
            p.fill(thrust ? '#ffa500' : '#999999');
          } else {
            p.fill('#e8e8e8');
          }
          p.text(seg.text, x, y);
        }
      };
      drawRow(row1, y1);
      drawRow(row2, y2);
      return;
    }

    p.textSize(narrow ? 11 : 12);
    p.textAlign(p.CENTER, p.CENTER);
    const yMid = stripTop + stripH / 2;
    const n = segments.length;

    for (let i = 0; i < n; i++) {
      const x = margin + ((i + 0.5) / n) * usableW;
      const seg = segments[i];
      if (seg.accent) {
        p.fill(thrust ? '#ffa500' : '#999999');
      } else {
        p.fill('#e8e8e8');
      }
      p.text(seg.text, x, yMid);
    }
  }

  // Control methods
  play(): void {
    this.isPlaying = true;
    this.simulationStartTime = this.p5Instance ? this.p5Instance.millis() : 0;
    this.lastUpdateTime = this.simulationStartTime;
  }

  pause(): void {
    this.isPlaying = false;
  }

  reset(): void {
    this.isPlaying = false;
    this.currentTimeIndex = 0;
    this.interpolatedTimeIndex = 0;
    this.trailPoints = [];
    this.trajectoryAnimationProgress = 0;
    this.lastUpdateTime = 0;
    this.simulationStartTime = 0;
    this.updateRocketPosition();
  }

  setPlaybackSpeed(speed: number): void {
    const oldSpeed = this.playbackSpeed;
    this.playbackSpeed = Math.max(0.1, Math.min(2.0, speed));
    
    // If simulation is playing, adjust the start time to maintain current position
    if (this.isPlaying && this.p5Instance) {
      const currentTime = this.p5Instance.millis();
      const elapsedRealTime = (currentTime - this.simulationStartTime) / 1000;
      const currentSimulationTime = elapsedRealTime * oldSpeed;
      
      // Calculate new start time for the new speed
      this.simulationStartTime = currentTime - (currentSimulationTime / this.playbackSpeed) * 1000;
      this.lastUpdateTime = currentTime;
    }
  }

  setTimeIndex(index: number): void {
    // Ensure index is within bounds
    const clampedIndex = Math.max(0, Math.min(index, this.maxTimeIndex));
    this.currentTimeIndex = clampedIndex;
    
    // Only reset simulation start time if we're not playing
    // If playing, adjust start time to maintain current playback speed
    if (this.isPlaying && this.p5Instance) {
      const currentTime = this.p5Instance.millis();
      const targetSimulationTime = this.simulationData && this.simulationData.time.length > clampedIndex 
        ? this.simulationData.time[clampedIndex] 
        : 0;
      
      // Calculate new start time to maintain playback speed
      this.simulationStartTime = currentTime - (targetSimulationTime / this.playbackSpeed) * 1000;
      this.lastUpdateTime = currentTime;
    } else if (this.p5Instance) {
      // If not playing, just reset the start time for future play
      this.simulationStartTime = this.p5Instance.millis();
      this.lastUpdateTime = this.simulationStartTime;
    }
    
    this.updateRocketPosition();
  }

  onTimeChange(event: Event): void {
    const target = event.target as HTMLInputElement;
    if (target) {
      const newIndex = +target.value;
      
      // Don't pause playback when user manually changes time
      // Just update the time index and let it continue playing
      this.setTimeIndex(newIndex);
    }
  }

  private drawTestElements(p: p5): void {
    // Draw a test rocket at launch position (vertical)
    p.push();
    p.translate(50, this.groundY - 30 - 20); // Move test rocket up by 20 pixels (reduced from 40)
    p.rotate(0); // Vertical orientation
    
    // Draw rocket image if available, otherwise fallback
    if (this.rocketImage && this.rocketImage.width > 0) {
      p.imageMode(p.CENTER);
      p.tint(255, 255, 255, 255);
      p.image(this.rocketImage, 0, 0, 80, 100); // Smaller size for test rocket
    } else {
      // Fallback geometric rocket - smaller size
      p.fill('#ff6b35');
      p.noStroke();
      p.rect(-40, -50, 80, 100, 20); // Reduced from 120x160 to 80x100
      
      p.fill('#ff4500');
      p.triangle(-30, -50, 30, -50, 0, -80); // Adjusted for smaller size
      
      p.fill('#666666');
      p.triangle(-40, 50, -50, 70, -40, 70); // Adjusted for smaller size
      p.triangle(40, 50, 50, 70, 40, 70); // Adjusted for smaller size
    }
    
    p.pop();
    
    // Draw test text
    p.fill('#E8E8E8');
    p.textSize(18);
    p.textAlign(p.CENTER);
    p.text('🚀 Simulation Ready', this.canvasWidth/2, this.canvasHeight/2 + 60);
    p.textSize(14);
    p.text('Click "Simulate" button to start', this.canvasWidth/2, this.canvasHeight/2 + 85);
    
    // Draw a sample trajectory line (parabolic) with thin dashed styling
    p.noFill();
    
    // Powered phase with thin dashed line
    this.drawTestDashedLine(p, 0, 10, 180, 100, 0, 160, 1.5);
    
    // Ballistic phase with thin dashed line
    this.drawTestDashedLine(p, 10, 20, 0, 120, 180, 160, 1.5);
  }

  // Getters for UI
  get currentTime(): number {
    if (!this.simulationData || this.simulationData.time.length === 0) return 0;
    
    // Ensure currentTimeIndex is within bounds
    const clampedTimeIndex = Math.max(0, Math.min(this.currentTimeIndex, this.simulationData.time.length - 1));
    const timeIndex = Math.floor(clampedTimeIndex);
    
    // Additional bounds checking for array access
    if (timeIndex < 0 || timeIndex >= this.simulationData.time.length) return 0;
    
    return this.simulationData.time[timeIndex];
  }

  get progress(): number {
    if (this.maxTimeIndex <= 0) return 0;
    return Math.min(100, Math.max(0, (this.currentTimeIndex / this.maxTimeIndex) * 100));
  }

  get isAtEnd(): boolean {
    return this.currentTimeIndex >= this.maxTimeIndex;
  }

  /** Total time label for the scrubber (avoids unsafe template access) */
  get endSimulationTimeLabel(): string {
    if (!this.simulationData?.time?.length || this.maxTimeIndex < 0) return '0.0';
    const t = this.simulationData.time;
    const idx = Math.min(this.maxTimeIndex, t.length - 1);
    const v = t[idx];
    return Number.isFinite(v) ? v.toFixed(1) : '0.0';
  }
}
