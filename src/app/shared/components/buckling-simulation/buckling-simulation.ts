import {
  Component,
  Input,
  OnInit,
  OnDestroy,
  ViewChild,
  ElementRef,
  AfterViewInit,
  OnChanges,
  SimpleChanges,
  ChangeDetectorRef,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

export interface BucklingSimulationResult {
  materialName: string;
  E_GPa: number;
  nu: number;
  sigma_y_MPa: number;
  rho_kgm3: number;
  r_mm: number;
  L_mm: number;
  Pa_N: number;
  KDF: number;
  SDF: number;
  FS_target: number;
  t_min_mm: number;
  sigma_cr_min: number;
  tahmini_agirlik_kg: number;
  delta_L_mm: number;
  delta_buckling_mm: number;
  Pcr: number;
  isSafe: boolean;
  bucklingOccurs: boolean;
}

@Component({
  selector: 'app-buckling-simulation',
  templateUrl: './buckling-simulation.html',
  styleUrls: ['./buckling-simulation.css'],
  imports: [CommonModule, TranslateModule],
  standalone: true
})
export class BucklingSimulationComponent implements OnInit, AfterViewInit, OnDestroy, OnChanges {
  @Input() results!: BucklingSimulationResult;
  @ViewChild('simulationCanvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;

  private readonly translate = inject(TranslateService);
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private animationId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastLayoutW = 0;
  private lastLayoutH = 0;

  /** Design axial load from drawing — shown immediately, no ramp animation. */
  currentLoad = 0;
  private readonly cylinderWidth = 56;

  private readonly gradientColors = {
    safe: ['#4CAF50', '#66BB6A'],
    warning: ['#FF9800', '#FFB74D'],
    danger: ['#F44336', '#EF5350']
  };

  private particles: Array<{ x: number; y: number; vx: number; vy: number; life: number }> = [];

  maxLoad = 1;

  constructor(private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.applyDesignLoad();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['results'] && this.results) {
      this.applyDesignLoad();
      this.particles = [];
      requestAnimationFrame(() => this.syncCanvasSize());
      this.cdr.markForCheck();
    }
  }

  private applyDesignLoad(): void {
    if (!this.results) {
      this.currentLoad = 0;
      this.maxLoad = 1;
      return;
    }
    this.currentLoad = this.results.Pa_N;
    this.maxLoad = Math.max(this.results.Pcr * 1.2, this.results.Pa_N, 1);
  }

  ngAfterViewInit(): void {
    this.canvas = this.canvasRef.nativeElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.syncCanvasSize();

    this.resizeObserver = new ResizeObserver(() => {
      this.syncCanvasSize();
    });
    this.resizeObserver.observe(this.canvas);

    this.startAnimation();
  }

  ngOnDestroy(): void {
    this.stopAnimation();
    this.resizeObserver?.disconnect();
  }

  /** Only updates backing-store size from CSS layout — never sets inline width/height (avoids growth loop). */
  private syncCanvasSize(): void {
    if (!this.canvas || !this.ctx) return;

    const w = Math.floor(this.canvas.clientWidth);
    const h = Math.floor(this.canvas.clientHeight);
    if (w < 16 || h < 16) return;
    if (w === this.lastLayoutW && h === this.lastLayoutH) return;

    this.lastLayoutW = w;
    this.lastLayoutH = h;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private getLayoutSize(): { width: number; height: number } {
    const dpr = window.devicePixelRatio || 1;
    return {
      width: this.canvas.width / dpr,
      height: this.canvas.height / dpr
    };
  }

  private stopAnimation(): void {
    if (this.animationId != null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  private startAnimation(): void {
    const animate = () => {
      this.draw();
      this.animationId = requestAnimationFrame(animate);
    };
    animate();
  }

  private draw(): void {
    if (!this.results || !this.ctx) return;
    this.syncCanvasSize();
    const { width, height } = this.getLayoutSize();
    if (width < 16 || height < 16) return;

    this.drawGradientBackground(width, height);
    this.drawEnhancedBackground(width, height);
    this.drawCylinder(width, height);
    this.drawParticles(width, height);
    this.drawEnhancedLoadIndicator(width, height);
    this.drawEnhancedInfo(width, height);
    this.drawStressVisualization(width, height);
  }

  private getCylinderLayout(height: number): { startY: number; drawHeight: number } {
    const topMargin = Math.max(36, height * 0.1);
    const bottomMargin = Math.max(28, height * 0.08);
    const drawHeight = Math.max(80, height - topMargin - bottomMargin);
    return { startY: topMargin, drawHeight };
  }

  private drawGradientBackground(width: number, height: number): void {
    const gradient1 = this.ctx.createLinearGradient(0, 0, 0, height);
    gradient1.addColorStop(0, '#0a0a14');
    gradient1.addColorStop(0.3, '#0f1423');
    gradient1.addColorStop(0.7, '#051932');
    gradient1.addColorStop(1, '#0a0a14');
    this.ctx.fillStyle = gradient1;
    this.ctx.fillRect(0, 0, width, height);

    const gradient2 = this.ctx.createRadialGradient(
      width / 2,
      height / 2,
      0,
      width / 2,
      height / 2,
      Math.max(width, height)
    );
    gradient2.addColorStop(0, 'rgba(74, 144, 226, 0.05)');
    gradient2.addColorStop(1, 'transparent');
    this.ctx.fillStyle = gradient2;
    this.ctx.fillRect(0, 0, width, height);
  }

  private drawEnhancedBackground(width: number, height: number): void {
    this.ctx.strokeStyle = 'rgba(74, 144, 226, 0.08)';
    this.ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 40) {
      this.ctx.beginPath();
      this.ctx.moveTo(x, 0);
      this.ctx.lineTo(x, height);
      this.ctx.stroke();
    }
    for (let y = 0; y < height; y += 40) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, y);
      this.ctx.lineTo(width, y);
      this.ctx.stroke();
    }
    this.ctx.strokeStyle = 'rgba(74, 144, 226, 0.45)';
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.moveTo(width / 2, 0);
    this.ctx.lineTo(width / 2, height);
    this.ctx.stroke();
  }

  private drawCylinder(width: number, height: number): void {
    const centerX = width / 2;
    const { startY, drawHeight } = this.getCylinderLayout(height);
    const endY = startY + drawHeight;
    this.drawDeformedCylinder(centerX, startY, endY, drawHeight, width);
    this.drawLoadArrows(centerX, startY);
  }

  /** Max lateral centerline offset so body + caps stay inside the canvas. */
  private getMaxAllowedDeflection(width: number, drawHeight: number): number {
    const sidePad = 16;
    const maxByWidth = width / 2 - this.cylinderWidth / 2 - sidePad;
    const maxByHeight = drawHeight * 0.36;
    return Math.max(6, Math.min(maxByWidth, maxByHeight));
  }

  private calculateDeflection(width: number, drawHeight: number): number {
    if (!this.results || this.results.Pcr <= 0 || this.currentLoad < this.results.Pcr) {
      return 0;
    }

    let raw = 0;
    if (this.results.L_mm > 0) {
      raw = (this.results.delta_buckling_mm / this.results.L_mm) * drawHeight;
    }
    if (raw <= 0) {
      const bucklingRatio = this.currentLoad / this.results.Pcr;
      raw = drawHeight * 0.5 * Math.sqrt(Math.max(0, bucklingRatio - 1));
    }

    return Math.min(raw, this.getMaxAllowedDeflection(width, drawHeight));
  }

  private drawDeformedCylinder(
    centerX: number,
    startY: number,
    endY: number,
    drawHeight: number,
    width: number
  ): void {
    const deflection = this.calculateDeflection(width, drawHeight);
    const status = this.getStatusColor();

    const gradient = this.ctx.createLinearGradient(
      centerX - this.cylinderWidth / 2,
      startY,
      centerX + this.cylinderWidth / 2,
      startY
    );
    gradient.addColorStop(0, status[0]);
    gradient.addColorStop(0.5, status[1]);
    gradient.addColorStop(1, status[0]);

    this.ctx.fillStyle = gradient;
    this.ctx.strokeStyle = status[0];
    this.ctx.lineWidth = 3;
    this.ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    this.ctx.shadowBlur = 8;
    this.ctx.shadowOffsetX = 2;
    this.ctx.shadowOffsetY = 2;

    if (deflection === 0) {
      this.ctx.fillRect(centerX - this.cylinderWidth / 2, startY, this.cylinderWidth, endY - startY);
      this.ctx.strokeRect(centerX - this.cylinderWidth / 2, startY, this.cylinderWidth, endY - startY);
    } else {
      this.drawDeformedCylinderPath(centerX, startY, endY, deflection);
    }

    this.ctx.shadowBlur = 0;
    this.ctx.shadowOffsetX = 0;
    this.ctx.shadowOffsetY = 0;
    this.drawCylinderCap(centerX, startY, deflection, 0);
    this.drawCylinderCap(centerX, endY, deflection, 1);
  }

  private drawDeformedCylinderPath(
    centerX: number,
    startY: number,
    endY: number,
    deflection: number
  ): void {
    const length = endY - startY;
    const segments = 40;
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const y = startY + t * length;
      const x = centerX + deflection * Math.sin(Math.PI * t);
      points.push({ x, y });
    }
    const status = this.getStatusColor();
    this.ctx.fillStyle = status[1];
    this.ctx.strokeStyle = status[0];
    this.ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i === 0) this.ctx.moveTo(p.x - this.cylinderWidth / 2, p.y);
      else this.ctx.lineTo(p.x - this.cylinderWidth / 2, p.y);
    }
    for (let i = points.length - 1; i >= 0; i--) {
      const p = points[i];
      this.ctx.lineTo(p.x + this.cylinderWidth / 2, p.y);
    }
    this.ctx.closePath();
    this.ctx.fill();
    this.ctx.stroke();
  }

  private drawCylinderCap(centerX: number, y: number, deflection: number, endFactor: number): void {
    const status = this.getStatusColor();
    const capX = centerX + deflection * (endFactor === 0 ? 0 : Math.sin(Math.PI));
    const gradient = this.ctx.createRadialGradient(capX, y, 0, capX, y, this.cylinderWidth / 2);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.25)');
    gradient.addColorStop(1, status[0]);
    this.ctx.fillStyle = gradient;
    this.ctx.strokeStyle = status[0];
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.ellipse(capX, y, this.cylinderWidth / 2, this.cylinderWidth / 4, 0, 0, 2 * Math.PI);
    this.ctx.fill();
    this.ctx.stroke();
  }

  private drawEnhancedLoadIndicator(width: number, _height: number): void {
    const indicatorX = width - 140;
    const indicatorY = 14;
    const indicatorWidth = 120;
    const indicatorHeight = 22;
    const loadRatio = Math.min(1, this.currentLoad / this.maxLoad);
    const barWidth = indicatorWidth * loadRatio;

    this.ctx.fillStyle = 'rgba(10, 10, 20, 0.88)';
    this.ctx.fillRect(indicatorX, indicatorY, indicatorWidth, indicatorHeight);
    this.ctx.fillStyle = loadRatio >= 1 ? '#ef4444' : loadRatio >= 0.8 ? '#f59e0b' : '#10b981';
    this.ctx.fillRect(indicatorX, indicatorY, barWidth, indicatorHeight);
    this.ctx.strokeStyle = 'rgba(74, 144, 226, 0.5)';
    this.ctx.lineWidth = 1.5;
    this.ctx.strokeRect(indicatorX, indicatorY, indicatorWidth, indicatorHeight);
    this.ctx.fillStyle = '#fff';
    this.ctx.font = 'bold 11px sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.fillText(
      `${this.currentLoad.toFixed(0)} N`,
      indicatorX + indicatorWidth / 2,
      indicatorY + 15
    );
  }

  private drawEnhancedInfo(width: number, _height: number): void {
    if (!this.results) return;
    const infoX = 12;
    const infoY = 12;
    const infoWidth = Math.min(200, width * 0.45);
    const infoHeight = 132;
    this.ctx.fillStyle = 'rgba(10, 10, 20, 0.88)';
    this.ctx.fillRect(infoX, infoY, infoWidth, infoHeight);
    this.ctx.strokeStyle = 'rgba(74, 144, 226, 0.4)';
    this.ctx.strokeRect(infoX, infoY, infoWidth, infoHeight);

    this.ctx.fillStyle = '#fff';
    this.ctx.font = 'bold 12px sans-serif';
    this.ctx.textAlign = 'left';
    this.ctx.fillText(
      this.translate.instant('buckling-simulation.canvas.simulationData'),
      infoX + 10,
      infoY + 20
    );

    const pcr = this.results.Pcr;
    const ratio = pcr > 0 ? this.currentLoad / pcr : 0;
    const isSafe = pcr > 0 && this.currentLoad < pcr;
    this.ctx.font = '11px sans-serif';
    const lines = [
      `${this.translate.instant('buckling-simulation.canvas.critical')}: ${pcr.toFixed(0)} N`,
      `${this.translate.instant('buckling-simulation.canvas.ratio')}: ${ratio.toFixed(2)}`,
      `${this.translate.instant('buckling-simulation.canvas.status')}: ${
        isSafe
          ? this.translate.instant('buckling-simulation.canvas.safe')
          : this.translate.instant('buckling-simulation.canvas.buckling')
      }`,
      `${this.results.t_min_mm.toFixed(2)} mm`
    ];
    lines.forEach((line, i) => {
      this.ctx.fillStyle = 'rgba(255,255,255,0.88)';
      this.ctx.fillText(line, infoX + 10, infoY + 38 + i * 16);
    });
  }

  private drawLoadArrows(centerX: number, startY: number): void {
    const arrowSize = 10;
    const arrowTop = Math.max(10, startY - 20);
    for (let i = 0; i < 3; i++) {
      const arrowX = centerX + (i - 1) * 16;
      const arrowY = arrowTop;
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      this.ctx.lineWidth = 2.5;
      this.ctx.beginPath();
      const arrowTip = Math.min(startY - 4, arrowY + 14);
      this.ctx.moveTo(arrowX, arrowY);
      this.ctx.lineTo(arrowX, arrowTip);
      this.ctx.stroke();
      this.ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      this.ctx.beginPath();
      this.ctx.moveTo(arrowX, arrowTip);
      this.ctx.lineTo(arrowX - arrowSize / 2, arrowTip - arrowSize);
      this.ctx.lineTo(arrowX + arrowSize / 2, arrowTip - arrowSize);
      this.ctx.closePath();
      this.ctx.fill();
    }
  }

  private drawParticles(width: number, height: number): void {
    if (!this.results || this.currentLoad <= this.results.Pcr) return;
    if (Math.random() < 0.2) {
      this.particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 2,
        vy: (Math.random() - 0.5) * 2,
        life: 1
      });
    }
    this.particles = this.particles.filter(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 0.02;
      if (p.life > 0) {
        this.ctx.fillStyle = `rgba(255, 100, 100, ${p.life})`;
        this.ctx.beginPath();
        this.ctx.arc(p.x, p.y, 2, 0, 2 * Math.PI);
        this.ctx.fill();
        return true;
      }
      return false;
    });
  }

  private drawStressVisualization(width: number, height: number): void {
    if (!this.results || this.currentLoad <= this.results.Pcr) return;
    const centerX = width / 2;
    const { startY, drawHeight } = this.getCylinderLayout(height);
    const endY = startY + drawHeight;
    this.ctx.strokeStyle = 'rgba(255, 100, 100, 0.55)';
    this.ctx.lineWidth = 1.5;
    for (let i = 0; i < 5; i++) {
      const y = startY + (drawHeight * i) / 4;
      this.ctx.beginPath();
      this.ctx.moveTo(centerX - this.cylinderWidth / 2 - 14, y);
      this.ctx.lineTo(centerX + this.cylinderWidth / 2 + 14, y);
      this.ctx.stroke();
    }
    void endY;
  }

  private getStatusColor(): string[] {
    if (!this.results || this.results.Pcr <= 0) return this.gradientColors.safe;
    const loadRatio = this.currentLoad / this.results.Pcr;
    if (loadRatio < 0.8) return this.gradientColors.safe;
    if (loadRatio < 1) return this.gradientColors.warning;
    return this.gradientColors.danger;
  }

  get loadRatioDisplay(): number {
    if (!this.results || this.results.Pcr <= 0) return 0;
    return this.currentLoad / this.results.Pcr;
  }

  get isBucklingState(): boolean {
    return !!this.results && this.results.Pcr > 0 && this.currentLoad >= this.results.Pcr;
  }
}
