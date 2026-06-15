// @ts-nocheck
import { Component, OnInit, AfterViewInit, OnDestroy, ElementRef, ViewChild, HostListener, ChangeDetectorRef } from '@angular/core';
import { MotorDataService, MotorData } from '../../shared/services/motor-data.service';
import { UnitSystemService, UnitSystem } from '../../shared/services/unit-system.service';
import { PdfReportService, PdfReportConfig } from '../../shared/services/pdf-report.service';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RocketSimulationComponent, SimulationData, RocketParams } from '../../shared/components/rocket-simulation/rocket-simulation';
import {
    BucklingSimulationComponent,
    BucklingSimulationResult
} from '../../shared/components/buckling-simulation/buckling-simulation';
import {
    runTrajectoryRk4Simulation,
    TrajectorySimResult
} from './trajectory-flight-sim';

// Interfaces for TypeScript typing
interface NoseCone {
    type: string;
    length: number;
    diameter: number;
    wallThickness: number;
    shape: string;
    tipRadius: number;
    material: string;
    finish: string;
    shoulderEnabled: boolean;
    shoulderLength: number;
    shoulderDiameter: number;
    shoulderThickness: number;
    aerodynamic: boolean;
    internalStructure: string;
    x: number;
    y: number;
    useDefaultColor?: boolean;
    customColor?: string;
    notes?: string;
    /** Bileşen ağacında gösterilecek özel ad (yoksa varsayılan etiket) */
    treeLabel?: string;
}

interface BodyComponent {
    type: string;
    id: number;
    length: number;
    diameter: number;
    wallThickness: number;
    material: string;
    finish: string;
    x: number;
    y: number;
    useDefaultColor?: boolean;
    customColor?: string;
    notes?: string;
    treeLabel?: string;
}

interface Fins {
    id: number;
    name: string;
    type: string;
    count: number;
    rootChord: number;
    tipChord: number;
    height: number;
    sweepLength: number;
    sweepAngle: number;
    thickness: number;
    crossSection: string;
    material: string;
    positionOffset: number;
    customPoints: number[][];
    x: number;
    y: number;
    parentBodyId: number | null;
    useDefaultColor?: boolean;
    customColor?: string;
    notes?: string;
}

interface Engine {
    type: string;
    length: number;
    diameter: number;
    totalWeight: number;
    propellantWeight: number;
    thrust: number;
    burnTime: number;
    delay: number;
    x: number;
    y: number;
    maxThrust?: number;
    totalImpulse?: number;
    useDefaultColor?: boolean;
    customColor?: string;
    notes?: string;
    itkiEgrisi?: { zaman_s: number; itki_N: number }[]; // Thrust profile data
    parentBodyId?: number | null;
    /** Motor kütle merkezini varsayılan (kuyruk − yarı uzunluk) konumundan buruna kaydırır; cm, istasyon burun ucundan. */
    motorCenterOffsetTowardNoseCm?: number;
    treeLabel?: string;
}

interface LaunchConditions {
    altitudeGround: number;
    latitudeDeg: number;
    windSpeedAvg: number;
    windSigma: number;
    turbIntensityPct: number;
    windDirDeg: number;
    railLengthCm: number;
    railAngleDeg: number;
}

/** Buckling Analysis / Simulation — MATLAB FS (user), KDF, DLF. */
interface BucklingAnalysisSettings {
    safetyFactor: number;
    kdf: number;
    dlf: number;
}

interface InternalComponent {
    type: string;
    id: number;
    name: string;
    length: number;
    diameter: number;
    weight: number;
    position: number;
    parentBodyId: number;
    x: number;
    y: number;
    useDefaultColor?: boolean;
    customColor?: string;
    notes?: string;
    treeLabel?: string;
}

interface CustomMaterial {
    name: string;
    density: number; // g/cm³
    yieldStrength?: number; // MPa - Akma Mukavemeti
    tensileStrength?: number; // MPa - Çekme Mukavemeti
    compressiveStrength?: number; // MPa - Basma Mukavemeti
    youngModulus?: number; // GPa - Elastisite Modülü (Young's Modulus)
    shearModulus?: number; // GPa - Kayma Modülü
    poissonRatio?: number; // Poisson Oranı (boyutsuz)
}

// Tree node interfaces for component tree
interface ComponentTreeNode {
    /** Genişletme / trackBy için sabit anahtar (görünen addan bağımsız) */
    treeId: string;
    name: string;
    type: string;
    id?: number;
    children?: ComponentTreeNode[];
    component?: any; // Reference to the actual component
}

interface ComponentTreeFlatNode {
    expandable: boolean;
    name: string;
    type: string;
    id?: number;
    level: number;
    component?: any;
}

@Component({
    selector: 'app-rocket-designer',
    templateUrl: './rocket-designer.html',
    styleUrls: ['./rocket-designer.css'],
    standalone: true,
    imports: [
        CommonModule,
        TranslateModule,
        RocketSimulationComponent,
        BucklingSimulationComponent
    ]
})
export class RocketDesignerComponent implements OnInit, AfterViewInit, OnDestroy {
    // Canvas and drawing properties
    canvas!: HTMLCanvasElement;
    ctx!: CanvasRenderingContext2D;

    @ViewChild('canvasCard') canvasCardRef!: ElementRef<HTMLDivElement>;
    @ViewChild('componentPanel') componentPanelRef!: ElementRef<HTMLElement>;
    @ViewChild('componentListPanel') componentListPanelRef!: ElementRef<HTMLElement>;
    
    // Services
    constructor(
        private motorDataService: MotorDataService,
        private unitSystemService: UnitSystemService,
        private pdfReportService: PdfReportService,
        private sanitizer: DomSanitizer,
        private cdr: ChangeDetectorRef,
        private translate: TranslateService
    ) {}
    
    // Unit system subscription
    private unitSystemSubscription?: Subscription;
    private languageSubscription?: Subscription;
    
    // Component arrays
    components: any[] = [];
    internalComponents: InternalComponent[] = [];
    bodyComponents: BodyComponent[] = [];
    
    // Individual components
    noseCone!: NoseCone;
    fins!: Fins;
    finsList: Fins[] = [];
    activeFinIndex: number = 0;
    engine!: Engine;
    launchConditions!: LaunchConditions;
    bucklingSettings: BucklingAnalysisSettings = {
        safetyFactor: 2.0,
        kdf: 0.65,
        dlf: 1.5
    };
    
    // Canvas properties
    scale: number = 3;
    originX: number = 0;
    originY: number = 0;
    minScale: number = 0.1;
    maxScale: number = 20;

    /**
     * CSS logical drawing size (px); drawing uses these dimensions (backing store = DPR × size).
     * On narrow viewports {@link updateRocketCanvasLayoutSize} shrinks width (4:3) to fit the card.
     */
    rocketCanvasLogicalWidth = 800;
    rocketCanvasLogicalHeight = 600;

    private canvasCardResizeObserver: ResizeObserver | null = null;
    private modalScrollIsolationBound = false;
    private readonly onModalWheelCapture = (e: WheelEvent): void => this.handleModalWheelCapture(e);

    triggerDesktopAction(buttonId: string): void {
        const actionElement = document.getElementById(buttonId) as HTMLButtonElement | null;
        actionElement?.click();
    }

    // Interaction properties
    isDragging: boolean = false;
    lastMouseX: number = 0;
    lastMouseY: number = 0;
    /** Canvas'ta anlamlı pan olduysa bir sonraki click seçimi yok sayılır */
    private canvasGestureDragged = false;
    private canvasPanPointerStart: { x: number; y: number } = { x: 0, y: 0 };
    /** İki parmak pinch-zoom (mesafe oranı önceki kareye göre). */
    private canvasPinchActive = false;
    private canvasPinchLastDistance = 0;
    highlightedComponentId: string | number | null = null;
    private pendingInternalFieldFocus: { componentId: number; property: string; caret: number | null } | null = null;
    
    // Custom materials
    customMaterials: { [key: string]: CustomMaterial } = {};
    
    // Component tree properties
    componentTreeData: ComponentTreeNode[] = [];
    expandedNodes: Set<string> = new Set();
    private collapsedNodes: Set<string> = new Set();
    actionMenuNodeId: string | null = null;
    copiedComponentNode: ComponentTreeNode | null = null;
    /** Ağaçta satır içi yeniden adlandırma */
    treeRenamingId: string | null = null;
    treeRenameValue: string = '';
    private treeRenameSkipBlur = false;
    /** Bileşen ağacı HTML5 sürükle-bırak */
    treeDragSource: ComponentTreeNode | null = null;
    treeDragOverId: string | null = null;
    private readonly treeInternalDragTypes = [
        'innerTube',
        'bulkhead',
        'engineBlock',
        'parachute',
        'shockCord',
        'massComponent',
        'avionicsPart'
    ] as const;
    
    // PDF Modal properties
    isPdfModalOpen: boolean = false;
    selectedPdfUrl: SafeResourceUrl = '';
    selectedPdfTitle: string = '';
    currentLanguage: string = 'en';
    
    // Modal backup values for cancel functionality
    private noseConeBackup: any = null;
    private bodyComponentsBackup: any[] = [];
    private internalComponentsBackup: any[] = [];
    private finsBackup: { finsList: Fins[]; activeFinIndex: number } | null = null;
    private engineBackup: any = null;
    private launchConditionsBackup: LaunchConditions | null = null;
    private readonly defaultModalOffsetX: number = 0;
    private readonly defaultModalOffsetY: number = 0;

    /** Üst toolbar analiz modalları: viewport üstünde; bileşen paneli hizası uygulanmaz. */
    private readonly finModalIdsToolbarTop: ReadonlySet<string> = new Set([
        'trajectoryAnalysisModal',
        'trajectory2dSimulationModal',
        'cdAnalysisModal',
        'stabilityAnalysisModal',
        'bucklingAnalysisModal',
        'bucklingSimulationModal',
        'weightSummaryModal',
        'launchConditionsModal'
    ]);
    
    // Editing component tracking for individual parameter modals
    private editingBodyComponentId: number | null = null;
    private editingInternalComponentId: number | null = null;
    private editingFinId: number | null = null;
    
    // Backup values for individual component parameter modals
    private editingBodyComponentBackup: any = null;
    private editingInternalComponentBackup: any = null;
    private editingFinBackup: any = null;
    
    // Track if component is newly added (to delete on cancel)
    private isNewlyAddedBodyComponent: boolean = false;
    private isNewlyAddedInternalComponent: boolean = false;
    private isNewlyAddedFin: boolean = false;
    
    /** Promise resolve for confirm dialog */
    private confirmResolve: ((value: boolean) => void) | null = null;

    /** Last RK4 trajectory result (MATLAB reference physics) */
    private trajectoryResult: TrajectorySimResult | null = null;

    /** 2D trajectory visualization (RK4 sonuçları → p5) */
    trajectorySimulationForView: SimulationData | null = null;
    bucklingSimulationForView: BucklingSimulationResult | null = null;
    trajectoryRocketParamsForView: RocketParams | null = null;
    
    ngOnInit(): void {
        this.currentLanguage = this.translate.getCurrentLang() || localStorage.getItem('selectedLanguage') || 'en';
        this.languageSubscription = this.translate.onLangChange.subscribe((ev) => {
            this.currentLanguage = ev.lang;
            this.localizeDefaultFinNames();
            this.updateComponentTree();
            setTimeout(() => {
                this.updateHTMLLabels();
                this.refreshComponentPanelStatusesFromDom();
                this.cdr.detectChanges();
            }, 0);
            this.cdr.markForCheck();
        });

        document.body.classList.add('rocket-designer-page');
        document.documentElement.classList.add('rocket-designer-page');

        this.unitSystemSubscription = this.unitSystemService.currentUnitSystem$.subscribe(() => {
            this.onUnitSystemChanged();
        });
    }
    
    ngOnDestroy(): void {
        this.canvasCardResizeObserver?.disconnect();
        this.canvasCardResizeObserver = null;

        // Remove class from body when component is destroyed
        document.body.classList.remove('rocket-designer-page');
        document.documentElement.classList.remove('rocket-designer-page');
        document.body.classList.remove('rd-modal-scroll-lock');
        document.documentElement.classList.remove('rd-modal-scroll-lock');

        if (this.modalScrollIsolationBound) {
            document.removeEventListener('wheel', this.onModalWheelCapture, { capture: true });
            this.modalScrollIsolationBound = false;
        }

        document.body.style.overflow = '';
        document.body.style.height = '';
        document.body.style.maxHeight = '';
        document.documentElement.style.overflow = '';
        document.documentElement.style.height = '';
        document.documentElement.style.maxHeight = '';

        if (this.unitSystemSubscription) {
            this.unitSystemSubscription.unsubscribe();
        }
        if (this.languageSubscription) {
            this.languageSubscription.unsubscribe();
        }
    }

    private finSetDefaultName(index1Based: number): string {
        return this.translate.instant('designStudio.finSetNumbered', { n: index1Based });
    }

    /** Dil değişince varsayılan kanat adlarını (Kanat Seti n / Fin Set n) güncelle */
    private localizeDefaultFinNames(): void {
        this.finsList.forEach((fin) => {
            const name = fin.name?.trim();
            if (!name) {
                return;
            }
            const m = name.match(/^(Kanat Seti|Fin Set)\s+(\d+)$/i);
            if (m) {
                fin.name = this.finSetDefaultName(parseInt(m[2], 10));
            }
        });
    }

    private internalComponentDefaultLabel(type: string): string {
        const keyMap: Record<string, string> = {
            innerTube: 'designStudio.internal.innerTube',
            bulkhead: 'designStudio.internal.bulkhead',
            engineBlock: 'designStudio.internal.engineBlock',
            parachute: 'designStudio.internal.parachute',
            shockCord: 'designStudio.internal.shockCord',
            massComponent: 'designStudio.internal.massComponent',
            avionicsPart: 'designStudio.internal.avionicsPart'
        };
        const key = keyMap[type];
        return key ? this.translate.instant(key) : type;
    }
    
    ngAfterViewInit(): void {
        this.initializeCanvas();
        this.initializeComponents();
        this.setupEventListeners();
        this.draw();
        
        // Üretici listesini yükle
        this.loadManufacturers();
        
        // Internal Components event listeners - DOM yüklendikten sonra ekle
        document.getElementById('addInnerTubeBtn')?.addEventListener('click', () => {
            this.addInnerTube();
        });

        document.getElementById('addBulkheadBtn')?.addEventListener('click', () => {
            this.addBulkhead();
        });

        document.getElementById('addEngineBlockBtn')?.addEventListener('click', () => {
            this.addEngineBlock();
        });

        document.getElementById('addParachuteBtn')?.addEventListener('click', () => {
            this.addParachute();
        });

        document.getElementById('addShockCordBtn')?.addEventListener('click', () => {
            this.addShockCord();
        });

        document.getElementById('addMassComponentBtn')?.addEventListener('click', () => {
            this.addMassComponent();
        });

        document.getElementById('addAvionicsPartBtn')?.addEventListener('click', () => {
            this.addAvionicsPart();
        });

        // Analysis button listeners from navbar
        window.addEventListener('openTrajectoryAnalysis', () => {
            this.openTrajectoryAnalysisModal();
        });

        window.addEventListener('openTrajectory2dSimulation', () => {
            this.openTrajectory2dSimulationModal();
        });

        window.addEventListener('openWeightSummary', () => {
            this.openWeightSummaryModal();
        });

        window.addEventListener('openCdAnalysis', () => {
            this.openCdAnalysisModal();
        });

        window.addEventListener('openLaunchConditions', () => {
            this.openLaunchConditionsModal();
        });

        window.addEventListener('openStabilityAnalysis', () => {
            this.openStabilityAnalysisModal();
        });

        window.addEventListener('openBucklingAnalysis', () => {
            this.openBucklingAnalysisModal();
        });

        window.addEventListener('openBucklingSimulation', () => {
            this.openBucklingSimulationModal();
        });

        // PDF Report button listeners
        document.getElementById('designReportBtn')?.addEventListener('click', () => {
            this.generateDesignReport();
        });

        document.getElementById('analysisReportBtn')?.addEventListener('click', () => {
            this.generateAnalysisReport();
        });

        document.getElementById('fixPositionsBtn')?.addEventListener('click', () => {
            this.fixExistingInternalComponentPositions();
        });
        
        // Setup all modal event listeners on init
        setTimeout(() => {
            this.setupAppDialogEvents();
            this.setupNoseConeModalEvents();
            this.setupBodyComponentsModalEvents();
            this.setupInternalComponentsModalEvents();
            this.setupFinsModalEvents();
            this.setupEngineModalEvents();
            this.setupLaunchConditionsModalEvents();
            this.setupCustomMaterialModalEvents();
            this.initAllModalResizeHandles();
            this.initModalScrollIsolation();
            // Initialize component tree
            this.updateComponentTree();
            
            // Update HTML labels and input fields with current unit system
            // This ensures that when MKS is selected, values are displayed correctly
            this.updateHTMLLabels();
            this.refreshComponentPanelStatusesFromDom();
            this.updateAllInputFields();
        }, 0);

        this.syncPanelHeights();
        requestAnimationFrame(() => {
            this.updateRocketCanvasLayoutSize();
            this.syncPanelHeights();
            if (this.canvas && this.ctx) {
                this.draw();
            }
        });

        const canvasCardEl = this.canvasCardRef?.nativeElement;
        if (typeof ResizeObserver !== 'undefined' && canvasCardEl) {
            this.canvasCardResizeObserver = new ResizeObserver(() => {
                this.updateRocketCanvasLayoutSize();
                this.syncPanelHeights();
                if (this.canvas && this.ctx) {
                    this.draw();
                }
            });
            this.canvasCardResizeObserver.observe(canvasCardEl);
        }
    }

    @HostListener('window:resize')
    onWindowResize(): void {
        this.updateRocketCanvasLayoutSize();
        this.syncPanelHeights();
        this.refreshOpenFinModalTransforms();
        if (this.canvas && this.ctx) {
            this.draw();
        }
    }

    private syncPanelHeights(): void {
        if (!this.canvasCardRef || !this.componentPanelRef || !this.componentListPanelRef) {
            return;
        }

        if (typeof window !== 'undefined' && window.innerWidth <= 768) {
            this.componentPanelRef.nativeElement.style.height = '';
            this.componentListPanelRef.nativeElement.style.height = '';
            return;
        }

        const canvasHeight = this.canvasCardRef.nativeElement.getBoundingClientRect().height;
        const targetHeight = Math.max(canvasHeight, 0);

        this.componentPanelRef.nativeElement.style.height = `${targetHeight}px`;
        this.componentListPanelRef.nativeElement.style.height = `${targetHeight}px`;
    }

    /**
     * Fits the rocket canvas to the canvas card on small screens (keeps 4:3), up to 800×600 on desktop.
     * Re-centers the origin when the logical size changes.
     */
    private updateRocketCanvasLayoutSize(): void {
        if (!this.canvas || !this.ctx) {
            return;
        }
        const host = this.canvasCardRef?.nativeElement;
        if (!host) {
            return;
        }
        const styles = getComputedStyle(host);
        const padX =
            (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
        const cardW = host.clientWidth;
        const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;
        // Eksen etiketi için yer: kart genişliğine göre (ultra geniş pencerede dar orta sütun için tutarlı)
        const labelReserveX = Math.min(64, Math.max(16, Math.round(cardW * 0.08)));
        const availW = Math.max(0, cardW - padX - labelReserveX);
        const minW = winW <= 480 ? 200 : 220;
        const maxW = 800;
        const targetW = Math.min(maxW, Math.max(minW, Math.floor(availW)));
        const targetH = Math.round((targetW * 600) / 800);
        const changed =
            targetW !== this.rocketCanvasLogicalWidth || targetH !== this.rocketCanvasLogicalHeight;
        this.rocketCanvasLogicalWidth = targetW;
        this.rocketCanvasLogicalHeight = targetH;
        if (changed) {
            this.originX = targetW / 2;
            this.originY = targetH / 2;
        }
        this.applyRocketCanvasHiDPI();
    }
    
    private applyRocketCanvasHiDPI(): void {
        if (!this.canvas || !this.ctx) {
            return;
        }
        const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
        const w = this.rocketCanvasLogicalWidth;
        const h = this.rocketCanvasLogicalHeight;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.ctx.imageSmoothingEnabled = true;
        (this.ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high';
    }

    private initializeCanvas(): void {
        this.canvas = document.getElementById('rocketCanvas') as HTMLCanvasElement;
        this.ctx = this.canvas.getContext('2d')!;
        this.updateRocketCanvasLayoutSize();

        // Bölüm 1: Koordinat sistemi — ölçek, canvas kartının gerçek genişliğine göre (pencere değil)
        const lw = this.rocketCanvasLogicalWidth;
        if (lw <= 400) {
            this.scale = 4.35;
        } else if (lw <= 600) {
            this.scale = 3.75;
        } else {
            this.scale = 3;
        }
        this.originX = this.rocketCanvasLogicalWidth / 2; // Sanal (0,0) noktasının canvas üzerindeki X konumu
        this.originY = this.rocketCanvasLogicalHeight / 2; // Sanal (0,0) noktasının canvas üzerindeki Y konumu
        
        // Sınırlar
        this.minScale = 0.1;
        this.maxScale = 20;
        
        // Pan işlemi için state değişkenleri
        this.isDragging = false;
        this.lastMouseX = 0;
        this.lastMouseY = 0;
        
        // Etkileşimli vurgulama için
        this.highlightedComponentId = null;
        
        // Özel malzemeleri saklamak için
        this.customMaterials = {};
    }

    // ========================================
    // UNIT SYSTEM HELPERS
    // ========================================
    
    /**
     * Get current unit system
     */
    private getCurrentUnitSystem(): UnitSystem {
        return this.unitSystemService.getCurrentUnitSystem();
    }
    
    /**
     * Get unit system info
     */
    private getUnitSystemInfo(): any {
        return this.unitSystemService.getUnitSystemInfo();
    }
    
    /**
     * Format number by removing unnecessary trailing zeros and decimal point if not needed
     * Does not round, only cleans up the display
     */
    private formatNumberClean(value: number): string {
        // Convert to string with enough precision to avoid rounding issues
        // Use up to 10 decimal places to capture precision, then clean up
        const str = value.toFixed(10);
        // Remove trailing zeros
        const cleaned = str.replace(/\.?0+$/, '');
        return cleaned;
    }
    
    /**
     * Parse numeric value from input string, supporting both comma and dot as decimal separator
     * This makes it easier for Turkish users to enter decimal values
     */
    private parseNumericInput(value: string): number {
        if (!value || value.trim() === '') {
            return NaN;
        }
        // Replace comma with dot for parsing
        const normalized = value.trim().replace(',', '.');
        // Remove any spaces
        const cleaned = normalized.replace(/\s/g, '');
        return parseFloat(cleaned);
    }
    
    /**
     * Validate and format numeric input for display
     * Allows user to type naturally with comma or dot
     */
    private formatNumericInput(value: string): string {
        if (!value) return '';
        // Allow digits, comma, dot, and minus sign
        const cleaned = value.replace(/[^\d,.\-]/g, '');
        // Only allow one decimal separator (comma or dot)
        const parts = cleaned.split(/[,.]/);
        if (parts.length > 2) {
            // If multiple separators, keep only the first one
            return parts[0] + (parts[1] ? ',' + parts.slice(1).join('') : '');
        }
        return cleaned;
    }
    
    /**
     * Setup input formatting for numeric inputs to allow comma/dot input
     * This makes it easier for users to enter decimal values
     */
    private setupNumericInputFormatting(input: HTMLInputElement): void {
        if (!input) return;
        
        // Allow user to type with comma or dot
        input.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Don't interfere if the value is empty or just a separator
            if (!target.value || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            // The parseNumericInput will handle the parsing, so we just need to allow typing
        });
        
        // Prevent invalid characters on keypress
        input.addEventListener('keypress', (e) => {
            const char = e.key;
            // Allow: digits, comma, dot, minus (only at start), backspace, delete, arrow keys, etc.
            if (!/[\d,.\-]/.test(char) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab', 'Enter'].includes(char)) {
                // Allow Ctrl/Cmd combinations (for copy/paste)
                if (!e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                }
            }
        });
    }
    
    /**
     * Convert length from MKS (meters) to current unit system for display
     */
    private formatLength(valueInMeters: number): string {
        const currentSystem = this.getCurrentUnitSystem();
        const converted = this.unitSystemService.convertLengthFromMKS(valueInMeters, currentSystem);
        const unitInfo = this.getUnitSystemInfo();
        return `${converted.toFixed(2)} ${unitInfo.lengthSymbol}`;
    }

    /** Hız: simülasyon m/s (MKS) → seçili birim (mm/s, cm/s, in/s, …) */
    private formatVelocity(valueInMKS: number, fractionDigits: number = 2): string {
        const currentSystem = this.getCurrentUnitSystem();
        const converted = this.unitSystemService.convertVelocityFromMKS(valueInMKS, currentSystem);
        const unitInfo = this.getUnitSystemInfo();
        return `${converted.toFixed(fractionDigits)} ${unitInfo.velocitySymbol}`;
    }
    
    /**
     * Convert length value from MKS (meters) to current unit system
     */
    private convertLengthFromMKS(valueInMeters: number): number {
        const currentSystem = this.getCurrentUnitSystem();
        return this.unitSystemService.convertLengthFromMKS(valueInMeters, currentSystem);
    }
    
    /**
     * Convert length value from current unit system to MKS (meters)
     */
    private convertLengthToMKS(value: number): number {
        const currentSystem = this.getCurrentUnitSystem();
        return this.unitSystemService.convertLengthToMKS(value, currentSystem);
    }

    /**
     * Gövde tüpü uzunluğu alanında ok ile artır/azalt: görünen uzunluk biriminde tam adım
     * (MMGS: 1000,0 → 1001,0). step=0.01 ondalık kısmı değiştirirdi.
     */
    private syncBodyTubeLengthInputSpinnerStep(lengthInput: HTMLInputElement | null): void {
        if (!lengthInput) {
            return;
        }
        lengthInput.setAttribute('min', '0');
        lengthInput.setAttribute('step', '1');
        lengthInput.setAttribute('lang', 'en');
    }

    /** Seçili birim sisteminde uzunluk gösterimi için adım (MMGS: 1 mm, CMGS: 1 cm, …). */
    private getBodyTubeLengthSpinStep(): number {
        return 1;
    }

    private applyBodyTubeLengthSpinStep(
        lengthInput: HTMLInputElement,
        component: any,
        direction: 1 | -1
    ): void {
        const step = this.getBodyTubeLengthSpinStep();
        let cur = this.parseNumericInput(lengthInput.value);
        if (isNaN(cur)) {
            cur = 0;
        }
        const next = cur + direction * step;
        if (next <= 0) {
            return;
        }
        lengthInput.value = next.toFixed(2);
        lengthInput.dispatchEvent(new Event('input', { bubbles: true }));
    }

    private setupBodyTubeLengthStepperControls(lengthInput: HTMLInputElement | null, component: any): void {
        if (!lengthInput) {
            return;
        }
        const inc = document.getElementById('bodyTubeLengthInc');
        const dec = document.getElementById('bodyTubeLengthDec');
        if (inc) {
            inc.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.applyBodyTubeLengthSpinStep(lengthInput, component, 1);
            };
        }
        if (dec) {
            dec.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.applyBodyTubeLengthSpinStep(lengthInput, component, -1);
            };
        }
        lengthInput.onkeydown = (e: KeyboardEvent) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') {
                return;
            }
            if (e.altKey || e.ctrlKey || e.metaKey) {
                return;
            }
            e.preventDefault();
            this.applyBodyTubeLengthSpinStep(lengthInput, component, e.key === 'ArrowUp' ? 1 : -1);
        };
        lengthInput.onwheel = (e: WheelEvent) => {
            if (document.activeElement !== lengthInput) {
                return;
            }
            e.preventDefault();
            this.applyBodyTubeLengthSpinStep(lengthInput, component, e.deltaY < 0 ? 1 : -1);
        };
    }
    
    /**
     * Convert mass from MKS (kilograms) to current unit system for display
     */
    private formatMass(valueInKg: number): string {
        const currentSystem = this.getCurrentUnitSystem();
        const converted = this.unitSystemService.convertMassFromMKS(valueInKg, currentSystem);
        const unitInfo = this.getUnitSystemInfo();
        return `${converted.toFixed(2)} ${unitInfo.massSymbol}`;
    }
    
    /**
     * Convert mass value from MKS (kilograms) to current unit system
     */
    private convertMassFromMKS(valueInKg: number): number {
        const currentSystem = this.getCurrentUnitSystem();
        return this.unitSystemService.convertMassFromMKS(valueInKg, currentSystem);
    }
    
    /**
     * Convert mass value from current unit system to MKS (kilograms)
     */
    private convertMassToMKS(value: number): number {
        const currentSystem = this.getCurrentUnitSystem();
        return this.unitSystemService.convertMassToMKS(value, currentSystem);
    }
    
    /**
     * Convert area from MKS (m²) to current unit system for display
     */
    private formatArea(valueInM2: number): string {
        const currentSystem = this.getCurrentUnitSystem();
        const converted = this.unitSystemService.convertAreaFromMKS(valueInM2, currentSystem);
        const unitInfo = this.getUnitSystemInfo();
        return `${converted.toFixed(2)} ${unitInfo.areaSymbol}`;
    }
    
    /**
     * Convert volume from MKS (m³) to current unit system for display
     * Note: Volume conversion is length^3
     */
    private formatVolume(valueInM3: number): string {
        const currentSystem = this.getCurrentUnitSystem();
        const lengthUnit = this.getUnitSystemInfo().lengthSymbol;
        const lengthInCurrentUnit = this.unitSystemService.convertLengthFromMKS(1, currentSystem);
        const volumeInCurrentUnit = valueInM3 * Math.pow(lengthInCurrentUnit, 3);
        return `${volumeInCurrentUnit.toFixed(2)} ${lengthUnit}³`;
    }
    
    /**
     * Convert density from MKS (kg/m³) to current unit system for display
     */
    private formatDensity(valueInKgM3: number): string {
        const currentSystem = this.getCurrentUnitSystem();
        const converted = this.unitSystemService.convertDensityFromMKS(valueInKgM3, currentSystem);
        const unitInfo = this.getUnitSystemInfo();
        return `${converted.toFixed(2)} ${unitInfo.densitySymbol}`;
    }
    
    /**
     * Handle unit system change - update only displays, NOT the actual values
     */
    private onUnitSystemChanged(): void {
        // Update HTML labels
        this.updateHTMLLabels();
        
        // Update ALL input fields (not just open modals) with converted values
        this.updateAllInputFields();
        
        // Update input fields in open modals
        this.updateOpenModalInputs();
        
        // Redraw canvas (drawing stays the same, only unit labels change)
        this.draw();
        
        // Update all displayed values (only display conversion)
        this.updateAllDisplays();
    }
    
    /**
     * Update all input fields with current unit system values
     */
    private updateAllInputFields(): void {
        // Update nose cone inputs (always update, not just when modal is open)
        this.updateNoseConeModalInputs();
        
        // Update body components inputs (always update, not just when modal is open)
        this.updateBodyComponentsModalInputs();
        
        // Update fins inputs (always update, not just when modal is open)
        this.updateFinsModalInputs();
        
        // Update internal components inputs (always update, not just when modal is open)
        this.updateInternalComponentsModalInputs();
        
        // Update engine inputs (always update, not just when modal is open)
        this.updateEngineModalInputs();

        // Update launch conditions inputs
        this.updateLaunchConditionsUI();
    }
    
    /**
     * Update input fields in currently open modals
     */
    private updateOpenModalInputs(): void {
        // Check if nose cone modal is open
        const noseConeModal = document.getElementById('noseConeModal');
        if (this.isFinOverlayVisible(noseConeModal)) {
            this.updateNoseConeModalInputs();
        }

        // Check if body components modal is open
        const bodyComponentsModal = document.getElementById('bodyComponentsModal');
        if (this.isFinOverlayVisible(bodyComponentsModal)) {
            this.updateBodyComponentsModalInputs();
        }

        // Check if fins modal is open
        const finsModal = document.getElementById('finsModal');
        if (this.isFinOverlayVisible(finsModal)) {
            this.updateFinsModalInputs();
        }

        // Check if internal components modal is open
        const internalComponentsModal = document.getElementById('internalComponentsModal');
        if (this.isFinOverlayVisible(internalComponentsModal)) {
            this.updateInternalComponentsModalInputs();
        }

        const launchConditionsModal = document.getElementById('launchConditionsModal');
        if (this.isFinOverlayVisible(launchConditionsModal)) {
            this.updateLaunchConditionsUI();
        }
    }
    
    /**
     * Update nose cone modal input fields with current unit system
     */
    private updateNoseConeModalInputs(): void {
        if (!this.noseCone) {
            return;
        }
        const noseConeLength = document.getElementById('noseConeLength') as HTMLInputElement;
        const noseConeDiameter = document.getElementById('noseConeDiameter') as HTMLInputElement;
        const noseConeWallThickness = document.getElementById('noseConeWallThickness') as HTMLInputElement;
        const noseConeTipRadius = document.getElementById('noseConeTipRadius') as HTMLInputElement;
        const noseConeShoulderLength = document.getElementById('noseConeShoulderLength') as HTMLInputElement;
        const noseConeShoulderDiameter = document.getElementById('noseConeShoulderDiameter') as HTMLInputElement;
        
        if (noseConeLength) {
            const lengthInM = this.noseCone.length / 100; // cm to m
            const convertedLength = this.convertLengthFromMKS(lengthInM);
            noseConeLength.value = convertedLength.toFixed(2);
        }
        if (noseConeDiameter) {
            const diameterInM = this.noseCone.diameter / 100; // cm to m
            const convertedDiameter = this.convertLengthFromMKS(diameterInM);
            noseConeDiameter.value = convertedDiameter.toFixed(2);
        }
        if (noseConeWallThickness) {
            const wallThicknessInM = this.noseCone.wallThickness / 1000; // mm to m
            const convertedWallThickness = this.convertLengthFromMKS(wallThicknessInM);
            noseConeWallThickness.value = convertedWallThickness.toFixed(6);
        }
        if (noseConeTipRadius) {
            const tipRadiusInM = this.noseCone.tipRadius / 1000; // mm to m
            const convertedTipRadius = this.convertLengthFromMKS(tipRadiusInM);
            noseConeTipRadius.value = convertedTipRadius.toFixed(2);
        }
        if (noseConeShoulderLength && this.noseCone.shoulderEnabled) {
            const shoulderLengthInM = this.noseCone.shoulderLength / 100; // cm to m
            const convertedShoulderLength = this.convertLengthFromMKS(shoulderLengthInM);
            noseConeShoulderLength.value = convertedShoulderLength.toFixed(2);
        }
        if (noseConeShoulderDiameter && this.noseCone.shoulderEnabled) {
            const shoulderDiameterInM = this.noseCone.shoulderDiameter / 100; // cm to m
            const convertedShoulderDiameter = this.convertLengthFromMKS(shoulderDiameterInM);
            noseConeShoulderDiameter.value = convertedShoulderDiameter.toFixed(2);
        }
    }
    
    /**
     * Update body components modal input fields with current unit system
     */
    private updateBodyComponentsModalInputs(): void {
        // Update body tube inputs if editing
        if (this.editingBodyComponentId !== null) {
            const component = this.bodyComponents.find(c => c.id === this.editingBodyComponentId);
            if (component) {
                const lengthInput = document.getElementById('bodyTubeLength') as HTMLInputElement;
                const diameterInput = document.getElementById('bodyTubeDiameter') as HTMLInputElement;
                
                if (lengthInput) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                    this.syncBodyTubeLengthInputSpinnerStep(lengthInput);
                }
                if (diameterInput) {
                    const diameterInM = component.diameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    diameterInput.value = convertedDiameter.toFixed(2);
                }
            }
        }
        
        // Also update the main body components modal inputs
        if (this.bodyComponents && this.bodyComponents.length > 0) {
            const firstBody = this.bodyComponents[0];
            const bodyTubeLength = document.getElementById('bodyTubeLength') as HTMLInputElement;
            const bodyTubeDiameter = document.getElementById('bodyTubeDiameter') as HTMLInputElement;
            
            if (bodyTubeLength && !this.editingBodyComponentId) {
                const lengthInM = firstBody.length / 100; // cm to m
                const convertedLength = this.convertLengthFromMKS(lengthInM);
                bodyTubeLength.value = convertedLength.toFixed(2);
                this.syncBodyTubeLengthInputSpinnerStep(bodyTubeLength);
            }
            if (bodyTubeDiameter && !this.editingBodyComponentId) {
                const diameterInM = firstBody.diameter / 100; // cm to m
                const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                bodyTubeDiameter.value = convertedDiameter.toFixed(2);
            }
        }
    }
    
    /**
     * Update fins modal input fields with current unit system
     */
    private updateFinsModalInputs(): void {
        const finRootChord = document.getElementById('finRootChord') as HTMLInputElement;
        const finTipChord = document.getElementById('finTipChord') as HTMLInputElement;
        const finHeight = document.getElementById('finHeight') as HTMLInputElement;
        const finSweepLength = document.getElementById('finSweepLength') as HTMLInputElement;
        
        if (finRootChord) {
            const rootChordInM = this.fins.rootChord / 100; // cm to m
            const convertedRootChord = this.convertLengthFromMKS(rootChordInM);
            finRootChord.value = convertedRootChord.toFixed(2);
        }
        if (finTipChord) {
            const tipChordInM = this.fins.tipChord / 100; // cm to m
            const convertedTipChord = this.convertLengthFromMKS(tipChordInM);
            finTipChord.value = convertedTipChord.toFixed(2);
        }
        if (finHeight) {
            const heightInM = this.fins.height / 100; // cm to m
            const convertedHeight = this.convertLengthFromMKS(heightInM);
            finHeight.value = convertedHeight.toFixed(2);
        }
        if (finSweepLength) {
            const sweepLengthInM = this.fins.sweepLength / 100; // cm to m
            const convertedSweepLength = this.convertLengthFromMKS(sweepLengthInM);
            finSweepLength.value = convertedSweepLength.toFixed(2);
        }
    }
    
    /**
     * Update internal components modal input fields with current unit system
     */
    private updateInternalComponentsModalInputs(): void {
        // Update all internal component parameter modals if they are open
        // This will be handled by individual parameter modal update methods
        // For now, we'll update common fields that might be visible
        
        // Inner Tube
        const innerTubeLength = document.getElementById('innerTubeModalLength') as HTMLInputElement;
        const innerTubeDiameter = document.getElementById('innerTubeModalOuterDiameter') as HTMLInputElement;
        if (innerTubeLength || innerTubeDiameter) {
            // Find the component being edited
            const component = this.internalComponents.find(c => 
                c.type === 'innerTube' && 
                (innerTubeLength || innerTubeDiameter)
            );
            if (component) {
                if (innerTubeLength) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    innerTubeLength.value = convertedLength.toFixed(2);
                }
                if (innerTubeDiameter) {
                    const diameterInM = component.diameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    innerTubeDiameter.value = convertedDiameter.toFixed(2);
                }
            }
        }
        
        // Parachute
        const parachuteMass = document.getElementById('parachuteModalMass') as HTMLInputElement;
        const parachuteDiameter = document.getElementById('parachuteModalPackedDiameter') as HTMLInputElement;
        const parachuteLength = document.getElementById('parachuteModalPackedLength') as HTMLInputElement;
        const parachuteCanopyDiam = document.getElementById('parachuteModalCanopyDiameter') as HTMLInputElement;
        const parachuteShroudLen = document.getElementById('parachuteModalShroudLineLength') as HTMLInputElement;
        const parachuteShroudCount = document.getElementById('parachuteModalShroudLineCount') as HTMLInputElement;
        const parachuteCanopyDrag = document.getElementById('parachuteModalCanopyDrag') as HTMLInputElement;
        if (parachuteMass || parachuteDiameter || parachuteLength || parachuteCanopyDiam || parachuteShroudLen || parachuteShroudCount || parachuteCanopyDrag) {
            const component = this.editingInternalComponentId
                ? this.internalComponents.find(c => c.type === 'parachute' && c.id === this.editingInternalComponentId)
                : this.internalComponents.find(c => c.type === 'parachute');
            if (component) {
                this.ensureParachuteExtendedFields(component);
                if (parachuteMass && component.mass != null) {
                    const massInKg = component.mass / 1000; // g to kg
                    const convertedMass = this.convertMassFromMKS(massInKg);
                    parachuteMass.value = convertedMass.toFixed(2);
                }
                if (parachuteDiameter) {
                    const dCm = component.packedDiameter ?? component.diameter;
                    const diameterInM = (dCm != null ? dCm : 8) / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    parachuteDiameter.value = convertedDiameter.toFixed(2);
                }
                if (parachuteLength) {
                    const lCm = component.packedLength ?? component.length;
                    const lengthInM = (lCm != null ? lCm : 12) / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    parachuteLength.value = convertedLength.toFixed(2);
                }
                if (parachuteCanopyDiam) {
                    const canopyCm = component.canopyDiameterCm ?? 40;
                    const canopyInM = canopyCm / 100;
                    parachuteCanopyDiam.value = this.convertLengthFromMKS(canopyInM).toFixed(2);
                }
                if (parachuteShroudLen) {
                    const slCm = component.shroudLineLengthCm ?? 0;
                    const slM = slCm / 100;
                    parachuteShroudLen.value = this.convertLengthFromMKS(slM).toFixed(2);
                }
                if (parachuteShroudCount) {
                    parachuteShroudCount.value = String(Math.max(0, Math.floor(Number(component.shroudLineCount) || 0)));
                }
                if (parachuteCanopyDrag) {
                    parachuteCanopyDrag.value = String(Number(component.canopyDragCoefficient ?? 0.8).toFixed(3));
                }
            }
        }
        
        // Mass Component
        const massComponentMass = document.getElementById('massComponentModalMass') as HTMLInputElement;
        const massComponentDiameter = document.getElementById('massComponentModalDiameter') as HTMLInputElement;
        const massComponentLength = document.getElementById('massComponentModalLength') as HTMLInputElement;
        if (massComponentMass || massComponentDiameter || massComponentLength) {
            const component = this.internalComponents.find(c => c.type === 'massComponent' && c.id === this.editingInternalComponentId);
            if (component) {
                if (massComponentMass && component.mass) {
                    const massInKg = component.mass / 1000; // g to kg
                    const convertedMass = this.convertMassFromMKS(massInKg);
                    massComponentMass.value = convertedMass.toFixed(2);
                }
                if (massComponentDiameter) {
                    const diameterInM = component.diameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    massComponentDiameter.value = convertedDiameter.toFixed(2);
                }
                if (massComponentLength) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    massComponentLength.value = convertedLength.toFixed(2);
                }
            }
        }
        
        // Bulkhead
        const bulkheadThickness = document.getElementById('bulkheadModalThickness') as HTMLInputElement;
        const bulkheadOuterDiameter = document.getElementById('bulkheadModalOuterDiameter') as HTMLInputElement;
        const bulkheadInnerDiameter = document.getElementById('bulkheadModalInnerDiameter') as HTMLInputElement;
        if (bulkheadThickness || bulkheadOuterDiameter || bulkheadInnerDiameter) {
            const component = this.internalComponents.find(c => c.type === 'bulkhead' && c.id === this.editingInternalComponentId);
            if (component) {
                if (bulkheadThickness) {
                    const thicknessInM = component.thickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    // Use more decimal places for small values to avoid rounding to 0.00
                    if (convertedThickness < 0.01) {
                        bulkheadThickness.value = convertedThickness.toFixed(4);
                    } else {
                        bulkheadThickness.value = convertedThickness.toFixed(2);
                    }
                }
                if (bulkheadOuterDiameter) {
                    const diameterInM = component.outerDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    bulkheadOuterDiameter.value = convertedDiameter.toFixed(2);
                }
                if (bulkheadInnerDiameter) {
                    const diameterInM = (component.innerDiameter || 0) / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    bulkheadInnerDiameter.value = convertedDiameter.toFixed(2);
                }
            }
        }
        
        // Avionics Part
        const avionicsWidth = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
        const avionicsHeight = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;
        if (avionicsWidth || avionicsHeight) {
            const component = this.internalComponents.find(c => c.type === 'avionicsPart');
            if (component) {
                if (avionicsWidth && component.width) {
                    const widthInM = component.width / 100; // cm to m
                    const convertedWidth = this.convertLengthFromMKS(widthInM);
                    avionicsWidth.value = convertedWidth.toFixed(2);
                }
                if (avionicsHeight && component.height) {
                    const heightInM = component.height / 100; // cm to m
                    const convertedHeight = this.convertLengthFromMKS(heightInM);
                    avionicsHeight.value = convertedHeight.toFixed(2);
                }
            }
        }
    }
    
    /**
     * Update engine modal input fields with current unit system
     */
    private updateEngineModalInputs(): void {
        const engineLength = document.getElementById('engineLength') as HTMLInputElement;
        const engineDiameter = document.getElementById('engineDiameter') as HTMLInputElement;
        const engineTotalWeight = document.getElementById('engineTotalWeight') as HTMLInputElement;
        const enginePropellantWeight = document.getElementById('enginePropellantWeight') as HTMLInputElement;
        
        // Engine length and diameter are stored in mm, convert to current unit system
        if (engineLength && this.engine) {
            const lengthInM = this.engine.length / 1000; // mm to m
            const convertedLength = this.convertLengthFromMKS(lengthInM);
            engineLength.value = convertedLength.toFixed(2);
        }
        
        if (engineDiameter && this.engine) {
            const diameterInM = this.engine.diameter / 1000; // mm to m
            const convertedDiameter = this.convertLengthFromMKS(diameterInM);
            engineDiameter.value = convertedDiameter.toFixed(2);
        }
        
        // Engine weight is stored in grams, convert to current unit system
        if (engineTotalWeight && this.engine) {
            const weightInKg = this.engine.totalWeight / 1000; // g to kg
            const convertedWeight = this.convertMassFromMKS(weightInKg);
            engineTotalWeight.value = convertedWeight.toFixed(2);
        }
        
        if (enginePropellantWeight && this.engine && this.engine.propellantWeight) {
            const propellantWeightInKg = this.engine.propellantWeight / 1000; // g to kg
            const convertedPropellantWeight = this.convertMassFromMKS(propellantWeightInKg);
            enginePropellantWeight.value = convertedPropellantWeight.toFixed(2);
        }

        const engineMotorOffset = document.getElementById('engineMotorOffsetTowardNose') as HTMLInputElement;
        if (engineMotorOffset && this.engine) {
            const offCm = this.engine.motorCenterOffsetTowardNoseCm ?? 0;
            const offM = offCm / 100;
            engineMotorOffset.value = this.convertLengthFromMKS(offM).toFixed(2);
        }
    }
    
    /**
     * Update all form controls (inputs, selects, checkboxes) for nose cone after import
     */
    private updateAllNoseConeFormControls(): void {
        if (!this.noseCone) return;

        // Update input fields (already handled by updateNoseConeModalInputs, but ensure all are set)
        this.updateNoseConeModalInputs();

        // Update select elements
        const noseConeShape = document.getElementById('noseConeShape') as HTMLSelectElement;
        if (noseConeShape && this.noseCone.shape) {
            noseConeShape.value = this.noseCone.shape;
        }

        const noseConeMaterial = document.getElementById('noseConeMaterial') as HTMLSelectElement;
        if (noseConeMaterial && this.noseCone.material) {
            // Ensure the material option exists, if not add it
            if (!Array.from(noseConeMaterial.options).some(opt => opt.value === this.noseCone.material)) {
                const option = document.createElement('option');
                option.value = this.noseCone.material;
                option.textContent = this.noseCone.material;
                const customOption = noseConeMaterial.querySelector('option[value="custom"]');
                if (customOption) {
                    noseConeMaterial.insertBefore(option, customOption);
                } else {
                    noseConeMaterial.appendChild(option);
                }
            }
            noseConeMaterial.value = this.noseCone.material;
        }

        const noseConeFinish = document.getElementById('noseConeFinish') as HTMLSelectElement;
        if (noseConeFinish && this.noseCone.finish) {
            noseConeFinish.value = this.noseCone.finish;
        }

        const noseConeInternalStructure = document.getElementById('noseConeInternalStructure') as HTMLSelectElement;
        if (noseConeInternalStructure && this.noseCone.internalStructure) {
            noseConeInternalStructure.value = this.noseCone.internalStructure;
        }

        // Update checkboxes
        const noseConeShoulderEnabled = document.getElementById('noseConeShoulderEnabled') as HTMLInputElement;
        if (noseConeShoulderEnabled) {
            noseConeShoulderEnabled.checked = this.noseCone.shoulderEnabled || false;
            const shoulderControls = document.getElementById('shoulderControls');
            if (shoulderControls) {
                shoulderControls.style.display = noseConeShoulderEnabled.checked ? 'block' : 'none';
            }
        }

        const noseConeAerodynamic = document.getElementById('noseConeAerodynamic') as HTMLInputElement;
        if (noseConeAerodynamic) {
            noseConeAerodynamic.checked = this.noseCone.aerodynamic || false;
        }

        const noseConeUseDefaultColor = document.getElementById('noseConeUseDefaultColor') as HTMLInputElement;
        if (noseConeUseDefaultColor) {
            noseConeUseDefaultColor.checked = this.noseCone.useDefaultColor !== false;
        }

        // Update color controls
        if (this.noseCone.customColor) {
            const noseConeColorHex = document.getElementById('noseConeColorHex') as HTMLInputElement;
            const noseConeColorPicker = document.getElementById('noseConeColorPicker') as HTMLInputElement;
            if (noseConeColorHex) {
                noseConeColorHex.value = this.noseCone.customColor;
            }
            if (noseConeColorPicker) {
                noseConeColorPicker.value = this.noseCone.customColor;
            }
        }

        // Update notes
        const noseConeNotes = document.getElementById('noseConeNotes') as HTMLTextAreaElement;
        if (noseConeNotes && this.noseCone.notes !== undefined) {
            noseConeNotes.value = this.noseCone.notes || '';
        }
    }

    /**
     * Update all form controls for body components after import
     */
    private updateAllBodyComponentsFormControls(): void {
        // Update inputs (already handled by updateBodyComponentsModalInputs)
        this.updateBodyComponentsModalInputs();

        // For each body component, update its specific form controls if modal is open
        this.bodyComponents.forEach(component => {
            // Material select for this component
            const materialSelect = document.getElementById(`material-${component.id}`) as HTMLSelectElement;
            if (materialSelect && component.material) {
                // Ensure the material option exists
                if (!Array.from(materialSelect.options).some(opt => opt.value === component.material)) {
                    const option = document.createElement('option');
                    option.value = component.material;
                    option.textContent = component.material;
                    const customOption = materialSelect.querySelector('option[value="custom"]');
                    if (customOption) {
                        materialSelect.insertBefore(option, customOption);
                    } else {
                        materialSelect.appendChild(option);
                    }
                }
                materialSelect.value = component.material;
            }

            // If editing this component, update all its form controls
            if (this.editingBodyComponentId === component.id) {
                // Body tube specific
                if (component.type === 'bodyTube') {
                    const finishSelect = document.getElementById('bodyTubeFinish') as HTMLSelectElement;
                    if (finishSelect && component.finish) {
                        finishSelect.value = component.finish;
                    }
                    const wallThicknessInput = document.getElementById('bodyTubeWallThickness') as HTMLInputElement;
                    if (wallThicknessInput && component.wallThickness !== undefined) {
                        const wallThicknessInM = component.wallThickness / 1000; // mm to m
                        const convertedWallThickness = this.convertLengthFromMKS(wallThicknessInM);
                        wallThicknessInput.value = convertedWallThickness.toFixed(6);
                    }
                }
                // Transition specific
                else if (component.type === 'transition') {
                    const transitionFromDiameter = document.getElementById('transitionFromDiameter') as HTMLInputElement;
                    const transitionToDiameter = document.getElementById('transitionToDiameter') as HTMLInputElement;
                    const transitionFinish = document.getElementById('transitionFinish') as HTMLSelectElement;
                    const transitionWallThickness = document.getElementById('transitionWallThickness') as HTMLInputElement;

                    if (transitionFromDiameter && component.fromDiameter !== undefined) {
                        const fromDiameterInM = component.fromDiameter / 100;
                        const convertedFromDiameter = this.convertLengthFromMKS(fromDiameterInM);
                        transitionFromDiameter.value = convertedFromDiameter.toFixed(2);
                    }
                    if (transitionToDiameter && component.toDiameter !== undefined) {
                        const toDiameterInM = component.toDiameter / 100;
                        const convertedToDiameter = this.convertLengthFromMKS(toDiameterInM);
                        transitionToDiameter.value = convertedToDiameter.toFixed(2);
                    }
                    if (transitionFinish && component.finish) {
                        transitionFinish.value = component.finish;
                    }
                    if (transitionWallThickness && component.wallThickness !== undefined) {
                        const wallThicknessInM = component.wallThickness / 1000; // mm to m
                        const convertedWallThickness = this.convertLengthFromMKS(wallThicknessInM);
                        transitionWallThickness.value = convertedWallThickness.toFixed(6);
                    }
                }
            }
        });
    }

    /**
     * Update all form controls for fins after import
     */
    private updateAllFinsFormControls(): void {
        if (!this.fins || this.finsList.length === 0) return;

        // Update input fields (already handled by updateFinsModalInputs)
        this.updateFinsModalInputs();

        // Update select elements
        const finType = document.getElementById('finType') as HTMLSelectElement;
        if (finType && this.fins.type) {
            finType.value = this.fins.type;
        }

        const finCount = document.getElementById('finCount') as HTMLInputElement;
        if (finCount && this.fins.count !== undefined) {
            finCount.value = this.fins.count.toString();
        }

        const finCrossSection = document.getElementById('finCrossSection') as HTMLSelectElement;
        if (finCrossSection && this.fins.crossSection) {
            finCrossSection.value = this.fins.crossSection;
        }

        const finMaterial = document.getElementById('finMaterial') as HTMLSelectElement;
        if (finMaterial && this.fins.material) {
            // Ensure the material option exists
            if (!Array.from(finMaterial.options).some(opt => opt.value === this.fins.material)) {
                const option = document.createElement('option');
                option.value = this.fins.material;
                option.textContent = this.fins.material;
                const customOption = finMaterial.querySelector('option[value="custom"]');
                if (customOption) {
                    finMaterial.insertBefore(option, customOption);
                } else {
                    finMaterial.appendChild(option);
                }
            }
            finMaterial.value = this.fins.material;
        }

        // Update fin thickness
        const finThickness = document.getElementById('finThickness') as HTMLInputElement;
        if (finThickness && this.fins.thickness !== undefined) {
            const thicknessInM = this.fins.thickness / 1000; // mm to m
            const convertedThickness = this.convertLengthFromMKS(thicknessInM);
            finThickness.value = convertedThickness.toFixed(2);
        }

        // Update fin position offset
        const finPositionOffset = document.getElementById('finPositionOffset') as HTMLInputElement;
        if (finPositionOffset && this.fins.positionOffset !== undefined) {
            const positionOffsetInM = this.fins.positionOffset / 100; // cm to m
            const convertedPositionOffset = this.convertLengthFromMKS(positionOffsetInM);
            finPositionOffset.value = convertedPositionOffset.toFixed(2);
        }

        // Update parent body selection
        const finParentBody = document.getElementById('finParentBody') as HTMLSelectElement;
        if (finParentBody && this.fins.parentBodyId !== undefined) {
            finParentBody.value = this.fins.parentBodyId ? this.fins.parentBodyId.toString() : '';
        }

        // Update color controls
        const finUseDefaultColor = document.getElementById('finUseDefaultColor') as HTMLInputElement;
        if (finUseDefaultColor) {
            finUseDefaultColor.checked = this.fins.useDefaultColor !== false;
        }

        if (this.fins.customColor) {
            const finColorHex = document.getElementById('finColorHex') as HTMLInputElement;
            const finColorPicker = document.getElementById('finColorPicker') as HTMLInputElement;
            if (finColorHex) {
                finColorHex.value = this.fins.customColor;
            }
            if (finColorPicker) {
                finColorPicker.value = this.fins.customColor;
            }
        }

        // Update notes
        const finNotes = document.getElementById('finNotes') as HTMLTextAreaElement;
        if (finNotes && this.fins.notes !== undefined) {
            finNotes.value = this.fins.notes || '';
        }
    }

    /**
     * Calculate rocket bounds (total length and max width)
     */
    private calculateRocketBounds(): { totalLength: number, maxWidth: number } {
        // Calculate total body components length
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        
        // Calculate total rocket length
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;
        const totalLength = this.noseCone.length + bodyComponentsLength + shoulderLength;
        
        // Calculate maximum width
        const bodyComponentsMaxWidth = this.bodyComponents.reduce((max, component) => {
            if (component.type === 'bodyTube') {
                return Math.max(max, component.diameter);
            } else if (component.type === 'transition') {
                return Math.max(max, component.fromDiameter, component.toDiameter);
            }
            return max;
        }, 0);
        
        const maxWidth = Math.max(
            this.noseCone.diameter, 
            bodyComponentsMaxWidth,
            this.noseCone.shoulderEnabled ? this.noseCone.shoulderDiameter : 0
        );
        
        return { totalLength, maxWidth };
    }

    /**
     * Center the rocket on canvas (similar to Design Analysis PDF)
     */
    private centerRocketOnCanvas(): void {
        if (!this.canvas) return;
        
        // Calculate rocket bounds
        const bounds = this.calculateRocketBounds();
        
        // Calculate canvas center
        const canvasCenterX = this.rocketCanvasLogicalWidth / 2;
        const canvasCenterY = this.rocketCanvasLogicalHeight / 2;
        
        // Calculate rocket dimensions
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;
        const noseConeLength = this.noseCone.length;
        
        // In drawRocket coordinate system:
        // - noseConeStartX = originX (world coordinate: 0)
        // - rocketStartX = originX - bodyComponentsLengthPx (world coordinate: -bodyComponentsLength)
        // - Nose cone extends from 0 to noseConeLength (world coordinates)
        // - Body components extend from -bodyComponentsLength to 0 (world coordinates)
        // - Shoulder (if enabled) extends from -shoulderLength to 0 (world coordinates)
        
        // Rocket's leftmost point (in world coordinates)
        const rocketLeftWorldX = -(bodyComponentsLength + shoulderLength);
        
        // Rocket's rightmost point (in world coordinates) - nose cone tip
        const rocketRightWorldX = noseConeLength;
        
        // Rocket center in world coordinates
        const rocketCenterWorldX = (rocketLeftWorldX + rocketRightWorldX) / 2;
        
        // Set originX so that rocket center aligns with canvas center
        // When rocket center is at world coordinate rocketCenterWorldX, 
        // it should appear at canvas center canvasCenterX
        this.originX = canvasCenterX - (rocketCenterWorldX * this.scale);
        
        // Keep originY at canvas center (vertical centering)
        this.originY = canvasCenterY;
    }

    /**
     * Update all form controls for engine after import
     */
    private updateAllEngineFormControls(): void {
        if (!this.engine) return;

        // Update input fields (already handled by updateEngineModalInputs)
        this.updateEngineModalInputs();

        // Update select elements
        const engineManufacturer = document.getElementById('engineManufacturer') as HTMLSelectElement;
        if (engineManufacturer && this.engine.manufacturer) {
            engineManufacturer.value = this.engine.manufacturer;
        }

        const engineDesignation = document.getElementById('engineDesignation') as HTMLSelectElement;
        if (engineDesignation && this.engine.designation) {
            engineDesignation.value = this.engine.designation;
        }

        // Update other engine properties if they exist
        const engineDelay = document.getElementById('engineDelay') as HTMLInputElement;
        if (engineDelay && this.engine.delay !== undefined) {
            engineDelay.value = this.engine.delay.toString();
        }

        const engineThrust = document.getElementById('engineThrust') as HTMLInputElement;
        if (engineThrust && this.engine.thrust !== undefined) {
            engineThrust.value = this.engine.thrust.toString();
        }

        const engineBurnTime = document.getElementById('engineBurnTime') as HTMLInputElement;
        if (engineBurnTime && this.engine.burnTime !== undefined) {
            engineBurnTime.value = this.engine.burnTime.toString();
        }

        // Update color controls
        const engineUseDefaultColor = document.getElementById('engineUseDefaultColor') as HTMLInputElement;
        if (engineUseDefaultColor) {
            engineUseDefaultColor.checked = this.engine.useDefaultColor !== false;
        }

        if (this.engine.customColor) {
            const engineColorHex = document.getElementById('engineColorHex') as HTMLInputElement;
            const engineColorPicker = document.getElementById('engineColorPicker') as HTMLInputElement;
            if (engineColorHex) {
                engineColorHex.value = this.engine.customColor;
            }
            if (engineColorPicker) {
                engineColorPicker.value = this.engine.customColor;
            }
        }

        // Update notes
        const engineNotes = document.getElementById('engineNotes') as HTMLTextAreaElement;
        if (engineNotes && this.engine.notes !== undefined) {
            engineNotes.value = this.engine.notes || '';
        }
    }

    /**
     * Update HTML labels with current unit system
     */
    private updateHTMLLabels(): void {
        const unitInfo = this.getUnitSystemInfo();
        const lengthUnit = unitInfo.lengthSymbol;
        const massUnit = unitInfo.massSymbol;
        const densityUnit = unitInfo.densitySymbol;
        
        // Update all labels - comprehensive approach
        const allLabels = document.querySelectorAll('label');
        allLabels.forEach((label: any) => {
            if (!label.textContent) return;
            
            let updated = false;
            let text = label.textContent;
            
            // Update length labels - cm, mm
            if (text.includes('(cm)')) {
                text = text.replace(/\(cm\)/g, `(${lengthUnit})`);
                updated = true;
            }
            if (text.includes('(mm)')) {
                // mm is also a length unit, convert to current system's base unit
                text = text.replace(/\(mm\)/g, `(${lengthUnit})`);
                updated = true;
            }
            
            // Update density labels
            if (text.includes('g/cm³')) {
                text = text.replace(/g\/cm³/g, densityUnit);
                updated = true;
            }
            
            // Update mass labels
            if (text.includes('(g)') && !text.includes('g/cm')) {
                text = text.replace(/\(g\)/g, `(${massUnit})`);
                updated = true;
            }
            
            // Update velocity labels
            if (text.includes('m/s')) {
                text = text.replace(/m\/s/g, unitInfo.velocitySymbol);
                updated = true;
            }
            
            // Update acceleration labels
            if (text.includes('m/s²')) {
                text = text.replace(/m\/s²/g, unitInfo.accelerationSymbol);
                updated = true;
            }
            
            if (updated) {
                label.textContent = text;
            }
        });
        
        // Update canvas scale labels - handle patterns like "X (cm)", "Y (in)", etc.
        const scaleLabels = document.querySelectorAll('.scale-label');
        scaleLabels.forEach((label: any) => {
            if (label.textContent) {
                let text = label.textContent;
                // Match patterns like "X (cm)", "Y (in)", "X (m)", etc. and replace the unit inside parentheses
                text = text.replace(/\([^)]+\)/g, `(${lengthUnit})`);
                // Also handle cases without parentheses (fallback)
                if (!text.includes('(')) {
                    text = text.replace(/cm|mm|m|in/g, lengthUnit);
                }
                label.textContent = text;
            }
        });
        
        // Update axis labels - handle patterns like "X (cm)", "Y (in)", etc.
        const axisLabels = document.querySelectorAll('.scale-y-label, .scale-x-label');
        axisLabels.forEach((label: any) => {
            if (label.textContent) {
                let text = label.textContent;
                // Match patterns like "X (cm)", "Y (in)", "X (m)", etc. and replace the unit inside parentheses
                text = text.replace(/\([^)]+\)/g, `(${lengthUnit})`);
                // Also handle cases without parentheses (fallback)
                if (!text.includes('(')) {
                    text = text.replace(/cm|mm|m|in/g, lengthUnit);
                }
                label.textContent = text;
            }
        });
        
        // Update specific label patterns
        this.updateSpecificLabels(unitInfo);
    }
    
    /**
     * Update specific label patterns that need special handling
     */
    private updateSpecificLabels(unitInfo: any): void {
        // Nose Cone labels
        this.updateLabelText('noseConeLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeDiameter', 'designStudio.labels.diameter', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeWallThickness', 'designStudio.labels.wallThickness', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeTipRadius', 'designStudio.labels.tipRadius', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeShoulderLength', 'designStudio.labels.shoulderLength', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeShoulderDiameter', 'designStudio.labels.shoulderDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('noseConeShoulderThickness', 'designStudio.labels.shoulderThickness', unitInfo.lengthSymbol);
        
        // Body Tube labels
        this.updateLabelText('bodyTubeLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('bodyTubeDiameter', 'designStudio.labels.diameter', unitInfo.lengthSymbol);
        this.updateLabelText('bodyTubeWallThickness', 'designStudio.labels.wallThickness', unitInfo.lengthSymbol);
        
        // Transition labels
        this.updateLabelText('transitionLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('transitionFromDiameter', 'designStudio.labels.fromDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('transitionToDiameter', 'designStudio.labels.toDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('transitionWallThickness', 'designStudio.labels.wallThickness', unitInfo.lengthSymbol);
        
        // Internal Components labels
        this.updateLabelText('innerTubeModalLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('innerTubeModalOuterDiameter', 'designStudio.labels.outerDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('innerTubeModalWallThickness', 'designStudio.labels.shellThickness', unitInfo.lengthSymbol);
        this.updateLabelText('innerTubeModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        this.updateLabelText('bulkheadModalThickness', 'designStudio.labels.thickness', unitInfo.lengthSymbol);
        this.updateLabelText('bulkheadModalOuterDiameter', 'designStudio.labels.outerDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('bulkheadModalInnerDiameter', 'designStudio.labels.innerDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('bulkheadModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        this.updateLabelText('engineBlockModalThickness', 'designStudio.labels.thickness', unitInfo.lengthSymbol);
        this.updateLabelText('engineBlockModalOuterDiameter', 'designStudio.labels.outerDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('engineBlockModalInnerDiameter', 'designStudio.labels.innerDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('engineBlockModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        // Fins labels
        this.updateLabelText('finRootChord', 'designStudio.labels.rootChord', unitInfo.lengthSymbol);
        this.updateLabelText('finTipChord', 'designStudio.labels.tipChord', unitInfo.lengthSymbol);
        this.updateLabelText('finHeight', 'designStudio.labels.finHeight', unitInfo.lengthSymbol);
        this.updateLabelText('finSweepLength', 'designStudio.labels.sweepLength', unitInfo.lengthSymbol);
        this.updateLabelPlain('finSweepAngle', 'designStudio.labels.sweepAngle');
        
        // Density labels
        this.updateLabelText('customMaterialDensity', 'designStudio.labels.density', unitInfo.densitySymbol);
        
        // Parachute labels
        this.updateLabelText('parachuteModalPackedDiameter', 'designStudio.labels.packedDiameter', unitInfo.lengthSymbol);
        this.updateLabelText('parachuteModalPackedLength', 'designStudio.labels.packedLength', unitInfo.lengthSymbol);
        this.updateLabelText('parachuteModalMass', 'designStudio.labels.mass', unitInfo.massSymbol);
        this.updateLabelText('parachuteModalCanopyDiameter', 'designStudio.labels.canopyDeployedDiameter', unitInfo.lengthSymbol);
        this.updateLabelPlain('parachuteModalCanopyDrag', 'designStudio.labels.dragCoefficient');
        this.updateLabelPlain('parachuteModalShroudLineCount', 'designStudio.labels.numberOfShroudLines');
        this.updateLabelText('parachuteModalShroudLineLength', 'designStudio.labels.shroudLineLength', unitInfo.lengthSymbol);
        this.updateLabelText('parachuteModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        // Shock Cord labels
        this.updateLabelText('shockCordModalLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('shockCordModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        // Mass Component labels
        this.updateLabelText('massComponentModalDiameter', 'designStudio.labels.diameter', unitInfo.lengthSymbol);
        this.updateLabelText('massComponentModalLength', 'designStudio.labels.lengthOrThickness', unitInfo.lengthSymbol);
        this.updateLabelText('massComponentModalMass', 'designStudio.labels.mass', unitInfo.massSymbol);
        this.updateLabelText('massComponentModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        // Avionics Part labels
        this.updateLabelText('avionicsPartModalWidth', 'designStudio.labels.width', unitInfo.lengthSymbol);
        this.updateLabelText('avionicsPartModalHeight', 'designStudio.labels.height', unitInfo.lengthSymbol);
        this.updateLabelText('avionicsPartModalPositionOffset', 'designStudio.labels.horizontalPosition', unitInfo.lengthSymbol);
        
        // Fin labels (additional)
        this.updateLabelText('finPositionOffset', 'designStudio.labels.positionFromRear', unitInfo.lengthSymbol);
        this.updateLabelText('customFinPositionOffset', 'designStudio.labels.positionFromRear', unitInfo.lengthSymbol);
        this.updateLabelText('finThickness', 'designStudio.labels.thickness', unitInfo.lengthSymbol);
        
        // Engine labels
        this.updateLabelText('engineLength', 'designStudio.labels.length', unitInfo.lengthSymbol);
        this.updateLabelText('engineDiameter', 'designStudio.labels.diameter', unitInfo.lengthSymbol);
        this.updateLabelText('engineMotorOffsetTowardNose', 'designStudio.labels.motorCenterOffsetNose', unitInfo.lengthSymbol);
        this.updateLabelText('engineTotalWeight', 'designStudio.labels.totalWeight', unitInfo.massSymbol);

        // Launch Conditions — uzunluk / hız birimleri
        this.updateLabelText('lcAltitudeGround', 'designStudio.labels.launchAltitude', unitInfo.lengthSymbol);
        this.updateLabelText('lcWindSpeedAvg', 'designStudio.labels.avgWindSpeed', unitInfo.velocitySymbol);
        this.updateLabelText('lcWindSigma', 'designStudio.labels.windStdDev', unitInfo.velocitySymbol);
        this.updateLabelText('lcRailLengthCm', 'designStudio.labels.railLength', unitInfo.lengthSymbol);
        this.updateLabelPlain('lcLatitudeDeg', 'designStudio.labels.latitudeDeg');
        this.updateLabelPlain('lcTurbIntensityPct', 'designStudio.labels.turbIntensityPct');
        this.updateLabelPlain('lcWindDirDeg', 'designStudio.labels.windDirectionMeteorological');
        this.updateLabelPlain('lcRailAngleDeg', 'designStudio.labels.railAngleFromVertical');
    }

    /** Label text + trailing colon (no dynamic unit suffix). */
    private updateLabelPlain(forAttribute: string, labelKey: string): void {
        const label = document.querySelector(`label[for="${forAttribute}"]`) as HTMLElement;
        if (label) {
            label.textContent = `${this.translate.instant(labelKey)}:`;
        }
    }
    
    /**
     * Helper method to update a specific label by its for attribute
     */
    private updateLabelText(forAttribute: string, labelKey: string, unit: string): void {
        const label = document.querySelector(`label[for="${forAttribute}"]`) as HTMLElement;
        if (label) {
            const labelText = this.translate.instant(labelKey);
            label.textContent = `${labelText} (${unit}):`;
        }
    }
    
    /**
     * Update all displayed values when unit system changes
     */
    private updateAllDisplays(): void {
        // Update component volumes, densities, etc.
        this.updateComponentVolumes();
        this.updateSummaryDisplays();
        // Force redraw
        this.draw();
    }
    
    /**
     * Update component volume displays
     */
    private updateComponentVolumes(): void {
        // Update nose cone properties
        this.updateNoseConeProperties();
        // Update fins properties
        this.updateFinsProperties();
        // Update body component properties
        this.bodyComponents.forEach(component => {
            this.updateBodyComponentProperties(component);
        });
        // Update internal component properties
        this.internalComponents.forEach(component => {
            this.updateInternalComponentProperties(component);
        });
    }
    
    /**
     * Update summary displays
     */
    private updateSummaryDisplays(): void {
        // Update total rocket properties
        this.updateTotalRocketProperties();
        // Update rocket info
        this.updateRocketInfo();
    }

    private initializeComponents(): void {
        // Nose Cone componentini başlat
        const defaultNoseColor = this.getStructuralMaterialColor('plastic');
        this.noseCone = {
            type: 'noseCone',
            length: 25,
            diameter: 10,
            wallThickness: 2, // mm
            shape: 'conical',
            tipRadius: 1, // mm
            material: 'plastic',
            finish: 'smooth',
            shoulderEnabled: false,
            shoulderLength: 3,
            shoulderDiameter: 9.5,
            shoulderThickness: 2,
            aerodynamic: false,
            internalStructure: 'hollow',
            x: 0,
            y: 0,
            useDefaultColor: true,
            customColor: defaultNoseColor,
            notes: ''
        };
        
        // Body Components dizisini başlat - varsayılan bir gövde tüpü ile
        this.bodyComponents = [
            {
                type: 'bodyTube',
                id: Date.now(),
                length: 30,
                diameter: 10,
                wallThickness: 2, // mm
                material: 'plastic',
                finish: 'smooth',
                x: 0,
                y: 0,
                useDefaultColor: true,
                customColor: this.getStructuralMaterialColor('plastic'),
                notes: ''
            }
        ];
        
        // Fin bileşenlerini başlat
        const defaultFins = this.createDefaultFin(this.finSetDefaultName(1));
        this.finsList = [defaultFins];
        this.fins = defaultFins;
        this.activeFinIndex = 0;
        
        // Engine componentini başlat
        const parentBodyId = this.bodyComponents.length > 0 ? this.bodyComponents[0].id : null;
        this.engine = {
            type: 'engine',
            length: 70, // mm cinsinden
            diameter: 18, // mm cinsinden
            totalWeight: 16.2,
            propellantWeight: 3.1,
            thrust: 4.8,
            burnTime: 0.66,
            delay: 3,
            x: 0,
            y: 0,
            useDefaultColor: true,
            customColor: this.getEngineDefaultColor(),
            notes: '',
            parentBodyId: parentBodyId,
            motorCenterOffsetTowardNoseCm: 0
        };

        this.launchConditions = {
            altitudeGround: 970,
            latitudeDeg: 38.4,
            windSpeedAvg: 2.0,
            windSigma: 0.2,
            turbIntensityPct: 10,
            windDirDeg: 90,
            railLengthCm: 600,
            railAngleDeg: 5
        };
        
        this.syncComponentsArray();
        this.updateRocketInfo();
        this.ensureDefaultColors();
        this.updateNoseConeProperties();
        this.updateAllBodyComponents();
        this.updateFinsProperties();
        this.updateEngineProperties();
        this.renderBodyComponents();
        this.refreshFinSelector();
        this.refreshNoseConeColorControls();
        this.refreshFinColorControls();
        this.refreshEngineColorControls();
        
        // Use safe method to avoid change detection issues
        this.safeRenderComponentList();
        
        // Mevcut bileşenler için componentNumber atama (migration)
        this.assignComponentNumbers();
        
        // Toplam roket özelliklerini güncelle (statik marj dahil)
        this.updateTotalRocketProperties();
    }

    private createDefaultFin(name: string, overrides: Partial<Fins> = {}): Fins {
        const parentBodyId = this.bodyComponents.length > 0 ? this.bodyComponents[0].id : null;
        const finId = Date.now() + Math.floor(Math.random() * 1000);

        const fin: Fins = {
            id: finId,
            name,
            type: 'trapezoidal',
            count: 4,
            rootChord: 12,
            tipChord: 6,
            height: 8,
            sweepLength: 4,
            sweepAngle: 15,
            thickness: 3,
            crossSection: 'square',
            material: overrides.material || 'plastic',
            positionOffset: 0,
            customPoints: [],
            x: 0,
            y: 0,
            parentBodyId,
            useDefaultColor: overrides.useDefaultColor ?? true,
            customColor: overrides.customColor,
            notes: '',
            ...overrides
        };
        fin.customColor = fin.customColor || this.getFinDefaultColor(fin);
        return fin;
    }

    private ensureActiveFin(): void {
        if (this.finsList.length === 0) {
            const fallbackFin = this.createDefaultFin(this.finSetDefaultName(1));
            this.finsList.push(fallbackFin);
        }

        if (this.activeFinIndex < 0 || this.activeFinIndex >= this.finsList.length) {
            this.activeFinIndex = 0;
        }

        this.fins = this.finsList[this.activeFinIndex];
        const supportedTypes = ['trapezoidal', 'elliptical', 'custom'];
        if (!supportedTypes.includes(this.fins.type)) {
            this.fins.type = 'trapezoidal';
        }
    }

    private refreshFinSelector(): void {
        this.ensureActiveFin();

        const selector = document.getElementById('finSelector') as HTMLSelectElement | null;
        const deleteBtn = document.getElementById('deleteFinBtn') as HTMLButtonElement | null;

        if (!selector) {
            return;
        }

        selector.innerHTML = '';

        this.finsList.forEach((fin, index) => {
            const option = document.createElement('option');
            option.value = fin.id.toString();
            option.textContent = fin.name || this.finSetDefaultName(index + 1);
            if (index === this.activeFinIndex) {
                option.selected = true;
            }
            selector.appendChild(option);
        });

        if (deleteBtn) {
            deleteBtn.disabled = this.finsList.length <= 1;
        }
    }

    private setActiveFinById(finId: number): void {
        const index = this.finsList.findIndex(fin => fin.id === finId);
        if (index === -1) {
            return;
        }

        this.activeFinIndex = index;
        this.fins = this.finsList[index];
        this.refreshFinParentSelection();
        this.refreshFinSelector();
        this.updateFinsUI();
        this.updateFinsProperties();
        this.draw();
    }

    private addNewFinSet(): void {
        const finNumber = this.finsList.length + 1;
            const newFin = this.createDefaultFin(this.finSetDefaultName(finNumber));
        this.finsList.push(newFin);
        this.activeFinIndex = this.finsList.length - 1;
        this.fins = newFin;

        this.refreshFinSelector();
        this.refreshFinParentSelection();
        this.updateFinsUI();
        this.updateFinsProperties();
        this.updateComponentTree();
        this.draw();
    }

    private deleteActiveFin(): void {
        const activeFin = this.finsList[this.activeFinIndex];
        if (!activeFin) {
            return;
        }
        this.deleteFinById(activeFin.id);
    }

    private deleteFinById(finId: number): void {
        if (this.finsList.length <= 1) {
            return;
        }

        const index = this.finsList.findIndex(fin => fin.id === finId);
        if (index === -1) {
            return;
        }

        this.finsList.splice(index, 1);

        if (this.finsList.length === 0) {
            this.finsList.push(this.createDefaultFin(this.finSetDefaultName(1)));
            this.activeFinIndex = 0;
        } else {
            if (index < this.activeFinIndex) {
                this.activeFinIndex = Math.max(0, this.activeFinIndex - 1);
            } else if (index === this.activeFinIndex) {
                this.activeFinIndex = Math.min(this.activeFinIndex, this.finsList.length - 1);
            }
        }

        this.ensureActiveFin();
        this.refreshFinSelector();
        this.refreshFinParentSelection();
        this.updateFinsUI();
        this.updateFinsProperties();
        this.updateComponentTree();
        this.draw();
    }

    private assignComponentNumbers(): void {
        // Gövde tüpleri için numara atama - sadece componentNumber'ı olmayanlara
        const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube' && !comp.componentNumber);
        bodyTubes.forEach((component, index) => {
            // Mevcut en yüksek numarayı bul ve bir artır
            const existingNumbers = this.bodyComponents
                .filter(comp => comp.type === 'bodyTube' && comp.componentNumber)
                .map(comp => comp.componentNumber);
            const maxNumber = existingNumbers.length > 0 ? Math.max(...existingNumbers) : 0;
            component.componentNumber = maxNumber + index + 1;
        });
        
        // Geçişler için numara atama - sadece componentNumber'ı olmayanlara
        const transitions = this.bodyComponents.filter(comp => comp.type === 'transition' && !comp.componentNumber);
        transitions.forEach((component, index) => {
            // Mevcut en yüksek numarayı bul ve bir artır
            const existingNumbers = this.bodyComponents
                .filter(comp => comp.type === 'transition' && comp.componentNumber)
                .map(comp => comp.componentNumber);
            const maxNumber = existingNumbers.length > 0 ? Math.max(...existingNumbers) : 0;
            component.componentNumber = maxNumber + index + 1;
        });
    }
    private setupEventListeners(): void {
        // Nose Cone kontrolleri
        const noseConeLength = document.getElementById('noseConeLength');
        const noseConeDiameter = document.getElementById('noseConeDiameter');
        const noseConeWallThickness = document.getElementById('noseConeWallThickness');
        const noseConeShape = document.getElementById('noseConeShape');
        const noseConeTipRadius = document.getElementById('noseConeTipRadius');
        const noseConeMaterial = document.getElementById('noseConeMaterial');
        const noseConeFinish = document.getElementById('noseConeFinish');
        const noseConeShoulderEnabled = document.getElementById('noseConeShoulderEnabled');
        const noseConeShoulderLength = document.getElementById('noseConeShoulderLength');
        const noseConeShoulderDiameter = document.getElementById('noseConeShoulderDiameter');
        const noseConeShoulderThickness = document.getElementById('noseConeShoulderThickness');
        const noseConeAerodynamic = document.getElementById('noseConeAerodynamic');
        const noseConeInternalStructure = document.getElementById('noseConeInternalStructure');
        const noseConeNotes = document.getElementById('noseConeNotes') as HTMLTextAreaElement | null;
        const noseConeUseDefaultColor = document.getElementById('noseConeUseDefaultColor') as HTMLInputElement | null;
        const noseConeColorHex = document.getElementById('noseConeColorHex') as HTMLInputElement | null;
        const noseConeColorPicker = document.getElementById('noseConeColorPicker') as HTMLInputElement | null;

        // Basic dimensions
        noseConeLength?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.noseCone.length = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeDiameter?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.noseCone.diameter = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeWallThickness?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value < 0) {
                return;
            }
            
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            let wallThicknessInMm = valueInM * 1000; // m to mm
            
            // Duvar kalınlığı yarı çaptan büyük olamaz
            const maxWallThicknessInMm = (this.noseCone.diameter / 2) * 10; // cm to mm (yarı çap)
            if (wallThicknessInMm > maxWallThicknessInMm) {
                wallThicknessInMm = maxWallThicknessInMm;
                // Input değerini de güncelle
                const maxWallThicknessInM = maxWallThicknessInMm / 1000; // mm to m
                const convertedMaxValue = this.convertLengthFromMKS(maxWallThicknessInM);
                target.value = convertedMaxValue.toFixed(6);
                this.showAlert(`Duvar kalınlığı yarı çaptan (${convertedMaxValue.toFixed(6)} ${this.getUnitSystemInfo().lengthSymbol}) büyük olamaz.`, 'warning');
            }
            
            this.noseCone.wallThickness = wallThicknessInMm;
            this.updateNoseConeProperties();
            this.draw();
        });

        // Shape and type
        noseConeShape?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLSelectElement;
            this.noseCone.shape = target.value;
            this.draw();
        });

        noseConeTipRadius?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma (0 geçerli bir değer)
            if (isNaN(value) || value < 0) {
                return;
            }
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.noseCone.tipRadius = valueInM * 1000; // m to mm
            this.draw();
        });

        // Material and finish
        noseConeMaterial?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLSelectElement;
            if (target.value === 'custom') {
                this.openCustomMaterialModal('noseConeMaterial');
            } else {
                this.noseCone.material = target.value;
                this.updateNoseConeProperties();
                this.refreshNoseConeColorControls();
                this.draw();
            }
        });

        noseConeFinish?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLSelectElement;
            this.noseCone.finish = target.value;
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeUseDefaultColor?.addEventListener('change', (e: Event) => {
            const checkbox = e.target as HTMLInputElement;
            this.noseCone.useDefaultColor = checkbox.checked;
            this.refreshNoseConeColorControls();
            this.draw();
        });

        noseConeColorHex?.addEventListener('input', (e: Event) => {
            if (this.noseCone.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            input.value = sanitized;
            if (noseConeColorPicker) {
                noseConeColorPicker.value = sanitized;
            }
            this.noseCone.customColor = sanitized;
            this.draw();
        });

        noseConeColorPicker?.addEventListener('input', (e: Event) => {
            if (this.noseCone.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            if (noseConeColorHex) {
                noseConeColorHex.value = sanitized;
            }
            this.noseCone.customColor = sanitized;
            this.draw();
        });

        // Shoulder controls
        noseConeShoulderEnabled?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLInputElement;
            this.noseCone.shoulderEnabled = target.checked;
            const shoulderControls = document.getElementById('shoulderControls');
            if (shoulderControls) {
                shoulderControls.style.display = target.checked ? 'block' : 'none';
            }
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeShoulderLength?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            this.noseCone.shoulderLength = value;
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeShoulderDiameter?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            this.noseCone.shoulderDiameter = value;
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeShoulderThickness?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            this.noseCone.shoulderThickness = value;
            this.updateNoseConeProperties();
            this.draw();
        });

        // Advanced options
        noseConeAerodynamic?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLInputElement;
            this.noseCone.aerodynamic = target.checked;
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeInternalStructure?.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLSelectElement;
            this.noseCone.internalStructure = target.value;
            this.updateNoseConeProperties();
            this.draw();
        });

        noseConeNotes?.addEventListener('input', (e: Event) => {
            const target = e.target as HTMLTextAreaElement;
            this.noseCone.notes = target.value;
        });

        // Body Components kontrolleri - dinamik event delegation
        document.getElementById('addBodyTubeBtn')?.addEventListener('click', () => {
            this.addBodyTube();
        });

        document.getElementById('addTransitionBtn')?.addEventListener('click', () => {
            this.addTransition();
        });

        // Eski body-components-container event listener'ları kaldırıldı - tüm parametreler artık modallar üzerinden yönetiliyor

        // Eski internal-components-container event listener'ları kaldırıldı - tüm parametreler artık modallar üzerinden yönetiliyor

        // Drag and Drop event listeners
        this.setupDragAndDrop();

        // Highlight interactions
        this.setupHighlightInteractions();

        // Header butonları
        document.getElementById('resetBtn').addEventListener('click', () => {
            this.resetRocket();
        });

        document.getElementById('exportBtn').addEventListener('click', () => {
            this.exportRocket();
        });

        document.getElementById('importBtn').addEventListener('click', () => {
            document.getElementById('importFileInput').click();
        });

        document.getElementById('importFileInput').addEventListener('change', (e: Event) => {
            const input = e.target as HTMLInputElement;
            if (input.files && input.files.length > 0) {
                this.importRocket(input.files[0]);
            }
        });

        // Fin kontrolleri
        const finSelector = document.getElementById('finSelector') as HTMLSelectElement | null;
        const addFinBtn = document.getElementById('addFinBtn');
        const deleteFinBtn = document.getElementById('deleteFinBtn');
        const finCount = document.getElementById('finCount');
        const finType = document.getElementById('finType');
        const finRootChord = document.getElementById('finRootChord');
        const finTipChord = document.getElementById('finTipChord');
        const finHeight = document.getElementById('finHeight');
        const finSweepLength = document.getElementById('finSweepLength');
        const finSweepAngle = document.getElementById('finSweepAngle');
        const finThickness = document.getElementById('finThickness');
        const finCrossSection = document.getElementById('finCrossSection');
        const finMaterial = document.getElementById('finMaterial');
        const finParentBodySelect = document.getElementById('finParentBodySelect') as HTMLSelectElement;
        const finNotes = document.getElementById('finNotes') as HTMLTextAreaElement | null;
        const finUseDefaultColor = document.getElementById('finUseDefaultColor') as HTMLInputElement | null;
        const finColorHex = document.getElementById('finColorHex') as HTMLInputElement | null;
        const finColorPicker = document.getElementById('finColorPicker') as HTMLInputElement | null;

        if (finSelector) {
            finSelector.addEventListener('change', (e) => {
                const target = e.target as HTMLSelectElement;
                const selectedId = parseInt(target.value, 10);
                if (!isNaN(selectedId)) {
                    this.setActiveFinById(selectedId);
                }
            });
        }

        // addFinBtn event listener is now handled in setupFinsModalEvents()
        // to avoid duplicate fin creation

        if (deleteFinBtn) {
            deleteFinBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.deleteActiveFin();
            });
        }

        finCount.addEventListener('input', (e) => {
            this.fins.count = parseInt(e.target.value) || 2;
            this.updateFinsProperties();
            this.draw();
        });

        finType.addEventListener('change', (e) => {
            this.fins.type = e.target.value;
            const finTypeValue = e.target.value;
            const isCustom = finTypeValue === 'custom';
            const isElliptical = finTypeValue === 'elliptical';
            
            // Özel tip seçildiğinde çizim butonunu, diğerlerinde boyut inputlarını göster/gizle
            document.getElementById('custom-fin-controls').style.display = isCustom ? 'block' : 'none';
            
            // Boyut inputlarını gizle/göster (Fin Tipi ve buton her zaman görünür)
            const dimensionInputs = document.getElementById('fin-dimension-inputs');
            if (dimensionInputs) {
                dimensionInputs.style.display = isCustom ? 'none' : 'block';
            }
            
            // Çizim Aracını Aç butonunu sadece Özel Şekil seçildiğinde göster
            const openFinDrawerBtnContainer = document.getElementById('openFinDrawerBtnContainer');
            if (openFinDrawerBtnContainer) {
                openFinDrawerBtnContainer.style.display = isCustom ? 'block' : 'none';
            }
            
            // Elliptical tip için sadece belirli alanları göster
            if (isElliptical) {
                // Gösterilecek alanlar: Root Chord, Height
                document.getElementById('finRootChordGroup').style.display = 'block';
                document.getElementById('finHeightGroup').style.display = 'block';
                // Gizlenecek alanlar: Tip Chord, Sweep Length, Sweep Angle, Position Offset
                document.getElementById('finTipChordGroup').style.display = 'none';
                document.getElementById('finSweepLengthGroup').style.display = 'none';
                document.getElementById('finSweepAngleGroup').style.display = 'none';
                document.getElementById('finPositionOffsetGroup').style.display = 'none';
            } else if (!isCustom) {
                // Trapezoidal tip için tüm alanları göster
                document.getElementById('finRootChordGroup').style.display = 'block';
                document.getElementById('finTipChordGroup').style.display = 'block';
                document.getElementById('finHeightGroup').style.display = 'block';
                document.getElementById('finSweepLengthGroup').style.display = 'block';
                document.getElementById('finSweepAngleGroup').style.display = 'block';
                document.getElementById('finPositionOffsetGroup').style.display = 'block';
            }
            
            // Konum değerlerini senkronize et
            if (e.target.value === 'custom') {
                // Regular fin position'dan custom fin position'a kopyala
                const regularPosition = document.getElementById('finPositionOffset').value;
                const regularPositionValue = document.getElementById('finPositionOffsetValue').value;
                document.getElementById('customFinPositionOffset').value = regularPosition;
                document.getElementById('customFinPositionOffsetValue').value = regularPositionValue;
            } else {
                // Custom fin position'dan regular fin position'a kopyala
                const customPosition = document.getElementById('customFinPositionOffset').value;
                const customPositionValue = document.getElementById('customFinPositionOffsetValue').value;
                document.getElementById('finPositionOffset').value = customPosition;
                document.getElementById('finPositionOffsetValue').value = customPositionValue;
            }
            
            this.updateFinsProperties();
            this.draw();
        });

        finRootChord.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.rootChord = valueInM * 100; // m to cm
            this.updateFinsProperties();
            this.draw();
        });

        finTipChord.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.tipChord = valueInM * 100; // m to cm
            this.updateFinsProperties();
            this.draw();
        });

        finHeight.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.height = valueInM * 100; // m to cm
            // Height değiştiğinde sweep angle'ı yeniden hesapla (height 0 değilse)
            if (this.fins.height > 0) {
                this.fins.sweepAngle = Math.atan(this.fins.sweepLength / this.fins.height) * (180 / Math.PI);
                const finSweepAngleInput = document.getElementById('finSweepAngle') as HTMLInputElement;
                if (finSweepAngleInput) finSweepAngleInput.value = this.fins.sweepAngle.toFixed(1);
            }
            this.updateFinsProperties();
            this.draw();
        });

        finSweepLength.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma (0 geçerli bir değer)
            if (isNaN(value) || value < 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.sweepLength = valueInM * 100; // m to cm
            // Açı hesaplaması: arctan(sweepLength / height) - height 0 değilse
            if (this.fins.height > 0) {
                this.fins.sweepAngle = Math.atan(this.fins.sweepLength / this.fins.height) * (180 / Math.PI);
                const finSweepAngleInput = document.getElementById('finSweepAngle') as HTMLInputElement;
                if (finSweepAngleInput) finSweepAngleInput.value = this.fins.sweepAngle.toFixed(1);
            }
            this.updateFinsProperties();
            this.draw();
        });

        finSweepAngle.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma (0 geçerli bir değer)
            if (isNaN(value) || value < 0) {
                return;
            }
            this.fins.sweepAngle = value;
            // Sweep Length hesaplaması: height * tan(açı * PI / 180) - height 0 değilse
            if (this.fins.height > 0) {
                this.fins.sweepLength = this.fins.height * Math.tan(this.fins.sweepAngle * Math.PI / 180);
                const finSweepLengthInput = document.getElementById('finSweepLength') as HTMLInputElement;
                if (finSweepLengthInput) finSweepLengthInput.value = (this.fins.sweepLength / 100).toFixed(2);
            }
            this.updateFinsProperties();
            this.draw();
        });

        // Fin konumu için event listener'lar (slider ve number input senkronizasyonu)
        const finPositionOffset = document.getElementById('finPositionOffset');
        const finPositionOffsetValue = document.getElementById('finPositionOffsetValue');
        
        // Slider değiştiğinde number input'u güncelle
        finPositionOffset.addEventListener('input', (e) => {
            const value = this.parseNumericInput(e.target.value) || 0;
            finPositionOffsetValue.value = value.toFixed(1);
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.positionOffset = valueInM * 100; // m to cm
            this.updateFinsProperties();
            this.draw();
        });
        
        // Number input değiştiğinde slider'ı güncelle
        finPositionOffsetValue.addEventListener('input', (e) => {
            const value = this.parseNumericInput(e.target.value) || 0;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            const positionOffsetInCm = valueInM * 100; // m to cm
            // Değeri max sınırı içinde tut (max değeri de birim sistemine göre ayarla)
            const maxValueInM = this.convertLengthToMKS(50); // 50 birim (varsayılan max)
            const maxValueInCm = maxValueInM * 100;
            const clampedValueInCm = Math.min(Math.max(positionOffsetInCm, 0), maxValueInCm);
            this.fins.positionOffset = clampedValueInCm;
            // Display değerlerini güncelle
            const clampedValueInM = clampedValueInCm / 100; // cm to m
            const clampedValue = this.convertLengthFromMKS(clampedValueInM);
            finPositionOffset.value = clampedValue.toFixed(1);
            finPositionOffsetValue.value = clampedValue.toFixed(1);
            this.updateFinsProperties();
            this.draw();
        });

        // Custom fin konumu için event listener'lar (slider ve number input senkronizasyonu)
        const customFinPositionOffset = document.getElementById('customFinPositionOffset');
        const customFinPositionOffsetValue = document.getElementById('customFinPositionOffsetValue');
        
        // Slider değiştiğinde number input'u güncelle
        customFinPositionOffset.addEventListener('input', (e) => {
            const value = this.parseNumericInput(e.target.value) || 0;
            customFinPositionOffsetValue.value = value.toFixed(1);
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.positionOffset = valueInM * 100; // m to cm
            this.updateFinsProperties();
            this.draw();
        });
        
        // Number input değiştiğinde slider'ı güncelle
        customFinPositionOffsetValue.addEventListener('input', (e) => {
            const value = this.parseNumericInput(e.target.value) || 0;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            const positionOffsetInCm = valueInM * 100; // m to cm
            // Değeri max sınırı içinde tut (max değeri de birim sistemine göre ayarla)
            const maxValueInM = this.convertLengthToMKS(50); // 50 birim (varsayılan max)
            const maxValueInCm = maxValueInM * 100;
            const clampedValueInCm = Math.min(Math.max(positionOffsetInCm, 0), maxValueInCm);
            this.fins.positionOffset = clampedValueInCm;
            // Display değerlerini güncelle
            const clampedValueInM = clampedValueInCm / 100; // cm to m
            const clampedValue = this.convertLengthFromMKS(clampedValueInM);
            customFinPositionOffset.value = clampedValue.toFixed(1);
            customFinPositionOffsetValue.value = clampedValue.toFixed(1);
            this.updateFinsProperties();
            this.draw();
        });

        finThickness.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.fins.thickness = valueInM * 1000; // m to mm
            this.updateFinsProperties();
            this.draw();
        });

        finCrossSection.addEventListener('change', (e) => {
            this.fins.crossSection = e.target.value;
            this.updateFinsProperties();
            this.draw();
        });

        finMaterial.addEventListener('change', (e) => {
            const target = e.target as HTMLSelectElement;
            if (target.value === 'custom') {
                this.openCustomMaterialModal('finMaterial');
            } else {
                this.fins.material = target.value;
                this.updateFinsProperties();
                this.refreshFinColorControls();
                this.draw();
            }
        });

        if (finNotes) {
            finNotes.addEventListener('input', (e) => {
                this.fins.notes = (e.target as HTMLTextAreaElement).value;
            });
        }

        finUseDefaultColor?.addEventListener('change', (e) => {
            const checkbox = e.target as HTMLInputElement;
            this.fins.useDefaultColor = checkbox.checked;
            this.refreshFinColorControls();
            this.draw();
        });

        finColorHex?.addEventListener('input', (e) => {
            if (this.fins.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            input.value = sanitized;
            if (finColorPicker) {
                finColorPicker.value = sanitized;
            }
            this.fins.customColor = sanitized;
            this.draw();
        });

        finColorPicker?.addEventListener('input', (e) => {
            if (this.fins.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            if (finColorHex) {
                finColorHex.value = sanitized;
            }
            this.fins.customColor = sanitized;
            this.draw();
        });

        if (finParentBodySelect) {
            finParentBodySelect.addEventListener('change', (e) => {
                const value = (e.target as HTMLSelectElement).value;
                const parsed = parseInt(value, 10);
                this.fins.parentBodyId = !isNaN(parsed) ? parsed : null;
                this.updateComponentTree();
                this.draw();
            });
        }

        this.refreshFinParentSelection();

        // Modal butonları için event listener'lar
        const openFinDrawerBtn = document.getElementById('openFinDrawerBtn');
        if (openFinDrawerBtn) {
            openFinDrawerBtn.addEventListener('click', () => {
                // Kanat Yapılandırması modalını kapat
                this.closeModal('finParameterModal');
                // Çizim aracını aç
                this.openFinDrawer();
            });
        }
        
        const closeFinModalBtn = document.getElementById('closeFinModalBtn');
        if (closeFinModalBtn) {
            closeFinModalBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeFinDrawer();
            });
        }
        
        const saveFinShapeBtn = document.getElementById('saveFinShapeBtn');
        if (saveFinShapeBtn) {
            saveFinShapeBtn.addEventListener('click', () => this.saveFinShape());
        }
        
        const resetFinShapeBtn = document.getElementById('resetFinShapeBtn');
        if (resetFinShapeBtn) {
            resetFinShapeBtn.addEventListener('click', () => this.resetFinShape());
        }
        
        // Özel malzeme modal event listener'ları - these are now handled in setupCustomMaterialModalEvents()

        // Engine kontrolleri
        const engineSelect = document.getElementById('engineSelect');
        const engineLength = document.getElementById('engineLength');
        const engineDiameter = document.getElementById('engineDiameter');
        const engineTotalWeight = document.getElementById('engineTotalWeight');
        const enginePropellantWeight = document.getElementById('enginePropellantWeight');
        const engineThrust = document.getElementById('engineThrust');
        const engineBurnTime = document.getElementById('engineBurnTime');
        const engineDelay = document.getElementById('engineDelay');
        const engineNotes = document.getElementById('engineNotes') as HTMLTextAreaElement | null;
        const engineUseDefaultColor = document.getElementById('engineUseDefaultColor') as HTMLInputElement | null;
        const engineColorHex = document.getElementById('engineColorHex') as HTMLInputElement | null;
        const engineColorPicker = document.getElementById('engineColorPicker') as HTMLInputElement | null;
        
        // Engine input'ları array olarak tanımla
        const engineInputs = [
            engineLength,
            engineDiameter,
            engineTotalWeight,
            enginePropellantWeight,
            engineThrust,
            engineBurnTime,
            engineDelay
        ];
        
        // Yeni eklenen API alanları
        const engineMaxThrust = document.getElementById('engineMaxThrust');
        const engineTotalImpulseInput = document.getElementById('engineTotalImpulseInput');

        // Motor arama butonu - mevcut listener'ı kaldır ve yenisini ekle
        const searchEngineBtn = document.getElementById('searchEngineBtn');
        if (searchEngineBtn) {
            // Mevcut listener'ı kaldır (clone ve replace yöntemi)
            const newSearchBtn = searchEngineBtn.cloneNode(true);
            searchEngineBtn.parentNode?.replaceChild(newSearchBtn, searchEngineBtn);
            // Yeni listener ekle
            (newSearchBtn as HTMLElement).addEventListener('click', () => {
                this.searchMotors();
            });
        }

        // Motor seçimi - Local verilerden motorları kullan
        engineSelect.addEventListener('change', async (e) => {
            if (!e.target.value) {
                // Özel motor seçildi, input'ları temizle
                engineLength.value = '';
                engineDiameter.value = '';
                engineTotalWeight.value = '';
                enginePropellantWeight.value = '';
                engineThrust.value = '';
                engineBurnTime.value = '';
                engineDelay.value = '';
                const offIn = document.getElementById('engineMotorOffsetTowardNose') as HTMLInputElement | null;
                if (offIn) {
                    offIn.value = '';
                }
            } else if (e.target.value.startsWith('custom-')) {
                // Özel motor seçildi, verileri manuel olarak doldur
                this.loadCustomMotorData(e.target.value);
                // Özel motor seçildi, input'ları readonly yap
                engineInputs.forEach(input => {
                    input.setAttribute('readonly', 'readonly');
                });
            } else {
                // Local verilerden motor verilerini yükle
                try {
                    const [uretici, tanimlama] = e.target.value.split('-');
                    const motor = await this.motorDataService.getMotorById(uretici, tanimlama);
                    
                    if (motor) {
                        // Motor verilerini form alanlarına doldur
                        // Convert from mm to current unit system for display
                        const lengthInM = motor.uzunluk_mm / 1000; // mm to m
                        const convertedLength = this.convertLengthFromMKS(lengthInM);
                        engineLength.value = convertedLength.toFixed(2);
                        
                        const diameterInM = motor.cap_mm / 1000; // mm to m
                        const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                        engineDiameter.value = convertedDiameter.toFixed(2);
                        
                        // Convert from grams to current unit system for display
                        const weightInKg = motor.toplamAgirlik_g / 1000; // g to kg
                        const convertedWeight = this.convertMassFromMKS(weightInKg);
                        engineTotalWeight.value = convertedWeight.toFixed(2);
                        
                        // Convert propellant weight from grams to current unit system for display
                        const propellantWeightInKg = motor.yakitAgirligi_g / 1000; // g to kg
                        const convertedPropellantWeight = this.convertMassFromMKS(propellantWeightInKg);
                        enginePropellantWeight.value = convertedPropellantWeight.toFixed(2);
                        engineDelay.value = motor.gecikme_s;
                        
                        // İtki eğrisinden hesaplanan değerler
                        if (motor.itkiEgrisi && motor.itkiEgrisi.length > 0) {
                            const avgThrust = this.motorDataService.calculateAverageThrust(motor.itkiEgrisi);
                            const maxThrust = this.motorDataService.calculateMaxThrust(motor.itkiEgrisi);
                            const totalImpulse = this.motorDataService.calculateTotalImpulse(motor.itkiEgrisi);
                            const burnTime = this.motorDataService.calculateBurnTime(motor.itkiEgrisi);
                            
                            engineThrust.value = avgThrust.toFixed(1);
                            engineMaxThrust.value = maxThrust.toFixed(1);
                            engineTotalImpulseInput.value = totalImpulse.toFixed(1);
                            engineBurnTime.value = burnTime.toFixed(2);
                            
                            // Engine nesnesini güncelle
                            this.engine.length = motor.uzunluk_mm; // mm cinsinden
                            this.engine.diameter = motor.cap_mm;
                            this.engine.totalWeight = motor.toplamAgirlik_g;
                            this.engine.propellantWeight = motor.yakitAgirligi_g;
                            this.engine.thrust = avgThrust;
                            this.engine.burnTime = burnTime;
                            this.engine.delay = parseFloat(motor.gecikme_s.split(',')[0]) || 3; // İlk gecikme değerini al
                            this.engine.maxThrust = maxThrust;
                            this.engine.totalImpulse = totalImpulse;
                            this.engine.itkiEgrisi = motor.itkiEgrisi; // Store thrust profile
                        }
                        
                        // Standart motor seçildi, input'ları readonly yap
                        engineInputs.forEach(input => {
                            input.setAttribute('readonly', 'readonly');
                        });
                        
                        // Çizimi güncelle
                        this.updateEngineProperties();
                        this.updateRocketInfo();
                        this.draw();
                    }
                } catch (error) {
                    console.error('Motor verisi yükleme hatası:', error);
                }
            }
        });

        // Engine input'ları
        engineLength.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.engine.length = valueInM * 1000; // m to mm
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        engineDiameter.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            this.engine.diameter = valueInM * 1000; // m to mm
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        const engineMotorOffsetTowardNose = document.getElementById('engineMotorOffsetTowardNose');
        if (engineMotorOffsetTowardNose) {
            engineMotorOffsetTowardNose.addEventListener('input', (e) => {
                const target = e.target as HTMLInputElement;
                if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                    return;
                }
                const value = this.parseNumericInput(target.value);
                if (isNaN(value)) {
                    return;
                }
                const valueInM = this.convertLengthToMKS(value);
                this.engine.motorCenterOffsetTowardNoseCm = valueInM * 100;
                this.updateEngineProperties();
                this.updateRocketInfo();
                this.draw();
            });
        }

        engineTotalWeight.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to grams (internal storage)
            const valueInKg = this.convertMassToMKS(value);
            this.engine.totalWeight = valueInKg * 1000; // kg to g
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        enginePropellantWeight.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to grams (internal storage)
            const valueInKg = this.convertMassToMKS(value);
            this.engine.propellantWeight = valueInKg * 1000; // kg to g
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        engineThrust.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            this.engine.thrust = value;
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        engineBurnTime.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            this.engine.burnTime = value;
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        engineDelay.addEventListener('input', (e) => {
            const target = e.target as HTMLInputElement;
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!target.value || target.value.trim() === '' || target.value === '-' || target.value === '.' || target.value === ',') {
                return;
            }
            const value = this.parseNumericInput(target.value);
            // Geçerli bir sayı değilse kontrol yapma (0 geçerli bir değer)
            if (isNaN(value) || value < 0) {
                return;
            }
            this.engine.delay = value;
            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        });

        engineNotes?.addEventListener('input', (e) => {
            const target = e.target as HTMLTextAreaElement;
            this.engine.notes = target.value;
        });

        engineUseDefaultColor?.addEventListener('change', (e) => {
            const checkbox = e.target as HTMLInputElement;
            this.engine.useDefaultColor = checkbox.checked;
            this.refreshEngineColorControls();
            this.draw();
        });

        engineColorHex?.addEventListener('input', (e) => {
            if (this.engine.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            input.value = sanitized;
            if (engineColorPicker) {
                engineColorPicker.value = sanitized;
            }
            this.engine.customColor = sanitized;
            this.draw();
        });

        engineColorPicker?.addEventListener('input', (e) => {
            if (this.engine.useDefaultColor) {
                return;
            }
            const input = e.target as HTMLInputElement;
            const sanitized = this.sanitizeHexColor(input.value);
            if (!sanitized) {
                return;
            }
            if (engineColorHex) {
                engineColorHex.value = sanitized;
            }
            this.engine.customColor = sanitized;
            this.draw();
        });

        // Zoom ve pan event listener'ları
        this.setupCanvasInteractions();
    }

    private setupCanvasInteractions(): void {
        const PAN_THRESHOLD_PX = 5;

        // Fare tekerleği ile zoom
        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            
            const rect = this.canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
            const newScale = this.scale * zoomFactor;
            
            // Scale sınırlarını kontrol et
            if (newScale >= this.minScale && newScale <= this.maxScale) {
                // Zoom merkezini mouse pozisyonuna göre ayarla
                const worldX = (mouseX - this.originX) / this.scale;
                const worldY = (mouseY - this.originY) / this.scale;
                
                this.scale = newScale;
                
                // Origin'i mouse pozisyonuna göre ayarla
                this.originX = mouseX - worldX * this.scale;
                this.originY = mouseY - worldY * this.scale;
                
                this.updateRocketInfo();
                this.draw();
            }
        });

        this.canvas.addEventListener('mousedown', (e) => {
            this.canvasGestureDragged = false;
            this.isDragging = false;
            this.canvasPanPointerStart = { x: e.clientX, y: e.clientY };
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;
            this.canvas.style.cursor = 'grabbing';
        });

        this.canvas.addEventListener('mousemove', (e) => {
            if ((e.buttons & 1) !== 1) {
                return;
            }
            if (!this.isDragging) {
                const sx = e.clientX - this.canvasPanPointerStart.x;
                const sy = e.clientY - this.canvasPanPointerStart.y;
                if (sx * sx + sy * sy < PAN_THRESHOLD_PX * PAN_THRESHOLD_PX) {
                    return;
                }
                this.isDragging = true;
                this.canvasGestureDragged = true;
            }
            this.originX += e.clientX - this.lastMouseX;
            this.originY += e.clientY - this.lastMouseY;
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;
            this.draw();
        });

        this.canvas.addEventListener('mouseup', () => {
            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });

        this.canvas.addEventListener('mouseleave', () => {
            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });

        this.canvas.style.cursor = 'grab';

        this.canvas.addEventListener('click', (e) => {
            if (this.canvasGestureDragged) {
                this.canvasGestureDragged = false;
                return;
            }
            const rect = this.canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const worldX = (mouseX - this.originX) / this.scale;
            const worldY = (mouseY - this.originY) / this.scale;

            const treeId = this.resolveCanvasClickToTreeId(mouseX, mouseY, worldX, worldY);
            if (!treeId) {
                return;
            }
            this.expandTreeAncestorsForTreeId(treeId);
            this.applyHighlightForCanvasTreeId(treeId);
            this.cdr.detectChanges();
            this.scrollTreeRowIntoView(treeId);
        });

        this.canvas.addEventListener('dblclick', (e) => {
            if (this.canvasGestureDragged) {
                this.canvasGestureDragged = false;
                return;
            }
            e.preventDefault();
            const rect = this.canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const worldX = (mouseX - this.originX) / this.scale;
            const worldY = (mouseY - this.originY) / this.scale;

            const treeId = this.resolveCanvasClickToTreeId(mouseX, mouseY, worldX, worldY);
            if (!treeId) {
                return;
            }
            this.expandTreeAncestorsForTreeId(treeId);
            this.applyHighlightForCanvasTreeId(treeId);
            this.openConfiguratorForCanvasTreeId(treeId);
            this.cdr.detectChanges();
            this.scrollTreeRowIntoView(treeId);
        });

        // Dokunmatik: iki parmak pinch-zoom, tek parmak pan
        this.canvas.addEventListener(
            'touchstart',
            (e: TouchEvent) => {
                if (e.touches.length >= 2) {
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    this.canvasPinchActive = true;
                    this.canvasPinchLastDistance = Math.max(
                        Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
                        1e-3
                    );
                    this.isDragging = false;
                    this.canvasGestureDragged = false;
                    return;
                }
                if (e.touches.length !== 1) {
                    return;
                }
                this.canvasPinchActive = false;
                this.canvasPinchLastDistance = 0;
                const t = e.touches[0];
                this.canvasGestureDragged = false;
                this.isDragging = false;
                this.canvasPanPointerStart = { x: t.clientX, y: t.clientY };
                this.lastMouseX = t.clientX;
                this.lastMouseY = t.clientY;
                this.canvas.style.cursor = 'grabbing';
            },
            { passive: true }
        );

        this.canvas.addEventListener(
            'touchmove',
            (e: TouchEvent) => {
                const rect = this.canvas.getBoundingClientRect();
                if (e.touches.length >= 2) {
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                    const mx = (t0.clientX + t1.clientX) / 2 - rect.left;
                    const my = (t0.clientY + t1.clientY) / 2 - rect.top;

                    if (!this.canvasPinchActive || this.canvasPinchLastDistance < 1e-3) {
                        this.canvasPinchActive = true;
                        this.canvasPinchLastDistance = Math.max(dist, 1e-3);
                        this.isDragging = false;
                        e.preventDefault();
                        return;
                    }

                    const ratio = dist / this.canvasPinchLastDistance;
                    let newScale = this.scale * ratio;
                    newScale = Math.max(this.minScale, Math.min(this.maxScale, newScale));

                    const worldX = (mx - this.originX) / this.scale;
                    const worldY = (my - this.originY) / this.scale;
                    this.scale = newScale;
                    this.originX = mx - worldX * this.scale;
                    this.originY = my - worldY * this.scale;

                    this.canvasPinchLastDistance = Math.max(dist, 1e-3);
                    this.canvasGestureDragged = true;
                    e.preventDefault();
                    this.updateRocketInfo();
                    this.draw();
                    return;
                }

                if (e.touches.length !== 1) {
                    return;
                }
                const t = e.touches[0];
                if (!this.isDragging) {
                    const sx = t.clientX - this.canvasPanPointerStart.x;
                    const sy = t.clientY - this.canvasPanPointerStart.y;
                    if (sx * sx + sy * sy < PAN_THRESHOLD_PX * PAN_THRESHOLD_PX) {
                        return;
                    }
                    this.isDragging = true;
                    this.canvasGestureDragged = true;
                }
                e.preventDefault();
                this.originX += t.clientX - this.lastMouseX;
                this.originY += t.clientY - this.lastMouseY;
                this.lastMouseX = t.clientX;
                this.lastMouseY = t.clientY;
                this.draw();
            },
            { passive: false }
        );

        this.canvas.addEventListener('touchend', (e: TouchEvent) => {
            if (e.touches.length >= 2) {
                return;
            }
            this.canvasPinchActive = false;
            this.canvasPinchLastDistance = 0;

            if (e.touches.length === 1) {
                const t = e.touches[0];
                this.canvasPanPointerStart = { x: t.clientX, y: t.clientY };
                this.lastMouseX = t.clientX;
                this.lastMouseY = t.clientY;
                this.isDragging = false;
                return;
            }

            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });

        this.canvas.addEventListener('touchcancel', () => {
            this.canvasPinchActive = false;
            this.canvasPinchLastDistance = 0;
            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });
    }
    private setupDragAndDrop(): void {
        // Eski container kaldırıldı - drag and drop artık kullanılmıyor
    }


    // Canvas tıklaması → bileşen ağacı treeId (çizim üstten alta isabet sırası)
    private resolveCanvasClickToTreeId(
        mouseX: number,
        mouseY: number,
        worldX: number,
        worldY: number
    ): string | null {
        const fin = this.pickFinAtCanvas(mouseX, mouseY);
        if (fin) {
            return `fins-${fin.id}`;
        }

        const internalId = this.pickInternalAtCanvas(mouseX, mouseY);
        if (internalId != null) {
            return `internal-${internalId}`;
        }

        if (this.isPointInNoseCone(worldX, worldY)) {
            return 'noseCone';
        }

        for (const component of this.bodyComponents) {
            if (this.isPointInComponent(worldX, worldY, component)) {
                return `body-${component.id}`;
            }
        }

        if (this.hitTestEngineCanvas(mouseX, mouseY)) {
            const mountId = this.getEngineMountBodyTubeId();
            if (mountId != null) {
                return `engine-${mountId}`;
            }
        }

        return null;
    }

    /** Çizimde çift tıklanan parça için ağaçtaki `onComponentSelect` ile aynı yapılandırma arayüzünü açar. */
    private openConfiguratorForCanvasTreeId(treeId: string): void {
        if (treeId === 'noseCone') {
            this.openNoseConeModal();
            return;
        }
        if (treeId.startsWith('fins-')) {
            const id = Number(treeId.slice(5));
            if (Number.isFinite(id)) {
                this.openFinParameterModal(id);
            }
            return;
        }
        if (treeId.startsWith('engine-')) {
            this.openEngineModal();
            return;
        }
        if (treeId.startsWith('body-')) {
            const id = Number(treeId.slice(5));
            const comp = this.bodyComponents.find(c => c.id === id);
            if (!comp) {
                return;
            }
            if (comp.type === 'bodyTube') {
                this.openBodyTubeParameterModal(id);
            } else if (comp.type === 'transition') {
                this.openTransitionParameterModal(id);
            }
            return;
        }
        if (treeId.startsWith('internal-')) {
            const id = Number(treeId.slice(9));
            const comp = this.internalComponents.find(c => c.id === id);
            if (!comp) {
                return;
            }
            switch (comp.type) {
                case 'innerTube':
                    this.openInnerTubeParameterModal(id);
                    break;
                case 'bulkhead':
                    this.openBulkheadParameterModal(id);
                    break;
                case 'engineBlock':
                    this.openEngineBlockParameterModal(id);
                    break;
                case 'parachute':
                    this.openParachuteParameterModal(id);
                    break;
                case 'massComponent':
                    this.openMassComponentParameterModal(id);
                    break;
                case 'shockCord':
                    this.openShockCordParameterModal(id);
                    break;
                case 'avionicsPart':
                    this.openAvionicsPartParameterModal(id);
                    break;
                default:
                    break;
            }
        }
    }

    private getEngineMountBodyTubeId(): number | null {
        if (!this.engine) {
            return null;
        }
        let selectedBodyTube =
            this.engine.parentBodyId != null
                ? this.bodyComponents.find(
                      comp => comp.id === this.engine.parentBodyId && comp.type === 'bodyTube'
                  ) ?? null
                : null;
        if (!selectedBodyTube) {
            const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
            selectedBodyTube = bodyTubes.length > 0 ? bodyTubes[bodyTubes.length - 1] : null;
        }
        return selectedBodyTube ? selectedBodyTube.id : null;
    }

    private findTreePathForTreeId(
        targetTreeId: string,
        nodes: ComponentTreeNode[] = this.componentTreeData,
        prefix: string[] = []
    ): string[] | null {
        for (const node of nodes) {
            const path = [...prefix, node.treeId];
            if (node.treeId === targetTreeId) {
                return path;
            }
            if (node.children?.length) {
                const sub = this.findTreePathForTreeId(targetTreeId, node.children, path);
                if (sub) {
                    return sub;
                }
            }
        }
        return null;
    }

    private expandTreeAncestorsForTreeId(targetTreeId: string): void {
        const path = this.findTreePathForTreeId(targetTreeId);
        if (!path || path.length < 2) {
            return;
        }
        for (let i = 0; i < path.length - 1; i++) {
            this.expandedNodes.add(path[i]);
            this.collapsedNodes.delete(path[i]);
        }
    }

    private applyHighlightForCanvasTreeId(treeId: string): void {
        if (treeId === 'noseCone') {
            this.applyHighlight('noseCone');
            return;
        }
        if (treeId.startsWith('body-')) {
            this.applyHighlight(treeId.slice(5));
            return;
        }
        if (treeId.startsWith('internal-')) {
            this.applyHighlight(Number(treeId.slice(9)));
            return;
        }
        if (treeId.startsWith('fins-')) {
            this.applyHighlight(Number(treeId.slice(5)));
            return;
        }
        if (treeId.startsWith('engine-')) {
            this.applyHighlight('engine');
        }
    }

    private scrollTreeRowIntoView(treeId: string): void {
        requestAnimationFrame(() => {
            const el = document.querySelector(`[data-tree-id="${treeId}"]`) as HTMLElement | null;
            el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
    }

    private pointInPolygon(px: number, py: number, poly: { x: number; y: number }[]): boolean {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i].x;
            const yi = poly[i].y;
            const xj = poly[j].x;
            const yj = poly[j].y;
            if ((yi > py) !== (yj > py)) {
                const xinters = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
                if (px < xinters) {
                    inside = !inside;
                }
            }
        }
        return inside;
    }

    private getFinAttachCanvasGeometry(
        fin: Fins
    ): { finStartX: number; attachRadius: number; originY: number } | null {
        if (this.bodyComponents.length === 0) {
            return null;
        }
        const bodyComponentsLength = this.bodyComponents.reduce((t, c) => t + c.length, 0);
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;
        let finsParent = this.bodyComponents.find(body => body.id === fin.parentBodyId) || null;
        if (!finsParent) {
            finsParent = this.bodyComponents[0];
        }
        const rocketStartX = this.originX - bodyComponentsLength * this.scale;
        const shoulderOffset = shoulderLength * this.scale;
        const baseStartX = rocketStartX - shoulderOffset;
        let parentStartX = baseStartX;
        const parentIndex = this.bodyComponents.findIndex(body => body.id === finsParent.id);
        for (let i = 0; i < parentIndex; i++) {
            parentStartX += this.bodyComponents[i].length * this.scale;
        }
        const attachComponent = finsParent;
        const attachDiameter =
            attachComponent.type === 'bodyTube'
                ? attachComponent.diameter
                : attachComponent.toDiameter;
        const attachRadius = (attachDiameter / 2) * this.scale;
        const finStartX = parentStartX + (fin.positionOffset * this.scale);
        return { finStartX, attachRadius, originY: this.originY };
    }

    private canvasPointInFin(fin: Fins, mx: number, my: number): boolean {
        const geo = this.getFinAttachCanvasGeometry(fin);
        if (!geo) {
            return false;
        }
        const { finStartX, attachRadius, originY } = geo;
        const finAngles: { angle: number }[] = [];
        for (let i = 0; i < fin.count; i++) {
            let angle: number;
            if (fin.count === 1) {
                angle = -Math.PI / 2;
            } else if (fin.count === 2) {
                angle = i === 0 ? Math.PI / 2 : -Math.PI / 2;
            } else {
                angle = (i / fin.count) * 2 * Math.PI;
            }
            finAngles.push({ angle });
        }
        finAngles.sort((a, b) => Math.sin(a.angle) - Math.sin(b.angle));
        for (let k = finAngles.length - 1; k >= 0; k--) {
            const sinAngle = Math.sin(finAngles[k].angle);
            if (fin.type === 'elliptical') {
                const h = fin.height * this.scale;
                const rc = fin.rootChord * this.scale;
                const sl = fin.sweepLength * this.scale;
                const rootY = originY + attachRadius * sinAngle;
                const tipY = originY + (attachRadius + h) * sinAngle;
                const p1x = finStartX;
                const p2x = finStartX + rc;
                const tipX = finStartX + rc - sl;
                const minX = Math.min(p1x, p2x, tipX) - 2;
                const maxX = Math.max(p1x, p2x, tipX) + 2;
                const minY = Math.min(rootY, tipY) - 2;
                const maxY = Math.max(rootY, tipY) + 2;
                if (mx >= minX && mx <= maxX && my >= minY && my <= maxY) {
                    return true;
                }
            } else if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                const h = fin.height * this.scale;
                const rc = fin.rootChord * this.scale;
                const sl = fin.sweepLength * this.scale;
                const rootY = originY + attachRadius * sinAngle;
                const tipY = originY + (attachRadius + h) * sinAngle;
                const pts: { x: number; y: number }[] = [];
                fin.customPoints.forEach((point: any) => {
                    const y_ratio = 1 - point.y;
                    const px = finStartX + point.x * rc - y_ratio * sl;
                    const py = rootY + (tipY - rootY) * y_ratio;
                    pts.push({ x: px, y: py });
                });
                if (pts.length >= 3 && this.pointInPolygon(mx, my, pts)) {
                    return true;
                }
            } else {
                const h = fin.height * this.scale;
                const rc = fin.rootChord * this.scale;
                const tc = fin.tipChord * this.scale;
                const sl = fin.sweepLength * this.scale;
                const rootY = originY + attachRadius * sinAngle;
                const tipY = originY + (attachRadius + h) * sinAngle;
                const p1x = finStartX;
                const p2x = finStartX + rc;
                const p3x = finStartX + rc - sl;
                const p4x = finStartX + rc - sl - tc;
                if (
                    this.pointInPolygon(mx, my, [
                        { x: p1x, y: rootY },
                        { x: p2x, y: rootY },
                        { x: p3x, y: tipY },
                        { x: p4x, y: tipY }
                    ])
                ) {
                    return true;
                }
            }
        }
        return false;
    }

    private pickFinAtCanvas(mx: number, my: number): Fins | null {
        for (let idx = this.finsList.length - 1; idx >= 0; idx--) {
            const fin = this.finsList[idx];
            if (this.canvasPointInFin(fin, mx, my)) {
                return fin;
            }
        }
        return null;
    }

    private computeInternalCanvasCenter(
        component: any,
        rocketStartX: number,
        centerY: number,
        noseConeTipX: number
    ): { cx: number; cy: number } | null {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
        if (!parentBodyTube) {
            return null;
        }
        let parentStartX = rocketStartX;
        const parentIndex = this.bodyComponents.findIndex(bodyComp => bodyComp.id === component.parentId);
        for (let i = 0; i < parentIndex; i++) {
            parentStartX += this.bodyComponents[i].length * this.scale;
        }
        const basePosition = component.positionFromTop;
        const componentLengthCm = this.getComponentLength(component);
        const componentLengthPx = componentLengthCm * this.scale;
        const offsetMultiplier = 0.5;
        let componentCenterX =
            parentStartX +
            parentBodyTube.length * this.scale -
            basePosition * this.scale -
            componentLengthPx / 2 +
            ((component.positionOffset || 0) * offsetMultiplier) * this.scale;
        const componentRightEdgeX = componentCenterX + componentLengthPx / 2;
        if (componentRightEdgeX > noseConeTipX) {
            componentCenterX = noseConeTipX - componentLengthPx / 2;
        }
        let componentCenterY = centerY;
        if (component.type === 'shockCord') {
            componentCenterY = centerY - ((component.verticalOffset || 0) * this.scale);
        }
        return { cx: componentCenterX, cy: componentCenterY };
    }

    private internalCanvasHitTest(mx: number, my: number, component: any, cx: number, cy: number): boolean {
        switch (component.type) {
            case 'innerTube':
            case 'engineBlock': {
                const halfW = (component.length * this.scale) / 2;
                const halfH = ((component.outerDiameter || 0) * this.scale) / 2;
                return Math.abs(mx - cx) <= halfW && Math.abs(my - cy) <= halfH;
            }
            case 'bulkhead': {
                const halfW = Math.max(((component.thickness || 2) / 10) * this.scale / 2, 3);
                const od = component.outerDiameter || 0;
                const halfH = (od * this.scale) / 2;
                return Math.abs(mx - cx) <= halfW && Math.abs(my - cy) <= halfH;
            }
            case 'parachute': {
                const halfLength = ((component.packedLength || component.length || 0) * this.scale) / 2;
                const halfWidth = (((component.packedDiameter || component.diameter) || 0) * this.scale) / 2;
                return Math.abs(mx - cx) <= halfLength && Math.abs(my - cy) <= halfWidth;
            }
            case 'shockCord': {
                const safeLengthCm = Math.max(component.length || 0, 1);
                const lineLengthPx = safeLengthCm * this.scale;
                const tri = this.getShockCordTriangleMetrics();
                const halfW = lineLengthPx / 2 + tri.widthPx + 4;
                const halfH = tri.heightPx / 2 + 4;
                return Math.abs(mx - cx) <= halfW && Math.abs(my - cy) <= halfH;
            }
            case 'massComponent': {
                const halfW = (component.length * this.scale) / 2;
                const halfH = ((component.diameter || 0) * this.scale) / 2;
                return Math.abs(mx - cx) <= halfW && Math.abs(my - cy) <= halfH;
            }
            case 'avionicsPart': {
                const widthPx = Math.max(component.width || 0.1, 0.1) * this.scale;
                const heightPx = Math.max(component.height || 0.1, 0.1) * this.scale;
                return Math.abs(mx - cx) <= widthPx / 2 && Math.abs(my - cy) <= heightPx / 2;
            }
            default:
                return false;
        }
    }

    private pickInternalAtCanvas(mx: number, my: number): number | null {
        const bodyComponentsLength = this.bodyComponents.reduce((t, c) => t + c.length, 0);
        const rocketStartX = this.originX - bodyComponentsLength * this.scale;
        const centerY = this.originY;
        const noseConeTipX = this.originX + this.noseCone.length * this.scale;

        for (let i = this.internalComponents.length - 1; i >= 0; i--) {
            const component = this.internalComponents[i];
            const c = this.computeInternalCanvasCenter(component, rocketStartX, centerY, noseConeTipX);
            if (c && this.internalCanvasHitTest(mx, my, component, c.cx, c.cy)) {
                return component.id;
            }
        }
        return null;
    }

    private hitTestEngineCanvas(mx: number, my: number): boolean {
        if (!this.engine) {
            return false;
        }
        const bodyComponentsLength = this.bodyComponents.reduce((t, c) => t + c.length, 0);
        const rocketStartX = this.originX - bodyComponentsLength * this.scale;
        const engineLengthPx = (this.engine.length / 10) * this.scale;

        let selectedBodyTube: BodyComponent | null =
            this.engine.parentBodyId != null
                ? this.bodyComponents.find(
                      comp => comp.id === this.engine.parentBodyId && comp.type === 'bodyTube'
                  ) ?? null
                : null;
        if (!selectedBodyTube) {
            const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
            selectedBodyTube = bodyTubes.length > 0 ? bodyTubes[bodyTubes.length - 1] : null;
        }
        if (!selectedBodyTube) {
            return false;
        }
        let selectedBodyTubeStartX = rocketStartX;
        const selectedBodyTubeIndex = this.bodyComponents.findIndex(comp => comp.id === selectedBodyTube!.id);
        for (let j = 0; j < selectedBodyTubeIndex; j++) {
            selectedBodyTubeStartX += this.bodyComponents[j].length * this.scale;
        }
        const tailStation = this.getBodyTailEdgeStationFromNoseTipCm(selectedBodyTubeIndex);
        const centerStation = this.getEngineCgFromNoseTipCm();
        const engineCenterX = selectedBodyTubeStartX + (tailStation - centerStation) * this.scale;
        const engineCenterY = this.originY;
        const halfW = (this.engine.diameter / 10) * this.scale / 2;
        const halfL = engineLengthPx / 2;
        return (
            mx >= engineCenterX - halfL &&
            mx <= engineCenterX + halfL &&
            my >= engineCenterY - halfW &&
            my <= engineCenterY + halfW
        );
    }

    private isPointInNoseCone(worldX: number, worldY: number): boolean {
        const noseConeLength = this.noseCone.length;
        const noseConeRadius = this.noseCone.diameter / 2;
        
        // Nose cone'un başlangıç noktası x=0'da
        if (worldX >= 0 && worldX <= noseConeLength) {
            const distanceFromCenter = Math.abs(worldY);
            const currentRadius = (noseConeRadius * (noseConeLength - worldX)) / noseConeLength;
            return distanceFromCenter <= currentRadius;
        }
        return false;
    }

    private isPointInComponent(worldX: number, worldY: number, component: any): boolean {
        // Body components'lerin konumlarını hesapla
        const bodyComponentsLength = this.bodyComponents.reduce((total, comp) => {
            return total + comp.length;
        }, 0);
        
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;
        const noseConeLength = this.noseCone.length;
        
        // Bileşenin başlangıç pozisyonunu hesapla
        let componentStartX = -bodyComponentsLength - shoulderLength - noseConeLength;
        
        // Bu bileşene kadar olan tüm bileşenlerin uzunluklarını topla
        const componentIndex = this.bodyComponents.indexOf(component);
        for (let i = 0; i < componentIndex; i++) {
            componentStartX += this.bodyComponents[i].length;
        }
        
        const componentEndX = componentStartX + component.length;
        
        if (worldX >= componentStartX && worldX <= componentEndX) {
            let componentRadius;
            if (component.type === 'bodyTube') {
                componentRadius = component.diameter / 2;
            } else if (component.type === 'transition') {
                // Transition için interpolasyon
                const progress = (worldX - componentStartX) / component.length;
                const fromRadius = component.fromDiameter / 2;
                const toRadius = component.toDiameter / 2;
                componentRadius = fromRadius + (toRadius - fromRadius) * progress;
            }
            
            const distanceFromCenter = Math.abs(worldY);
            return distanceFromCenter <= componentRadius;
        }
        
        return false;
    }

    private setupHighlightInteractions(): void {
        const simpleCardHighlights = [
            { selector: '#noseConeBox', id: 'noseCone' },
            { selector: '#bodyComponentsBox', id: 'bodyComponents' },
            { selector: '#internalComponentsBox', id: 'internalComponents' },
            { selector: '#finsBox', id: 'fins' },
            { selector: '#engineBox', id: 'engine' }
        ];

        simpleCardHighlights.forEach(item => {
            const element = document.querySelector(item.selector) as HTMLElement | null;
            this.attachSimpleHighlightTrigger(element, item.id);
        });

        this.attachSimpleHighlightTrigger(
            document.querySelector('#noseConeModal .fin-modal-body') as HTMLElement | null,
            'noseCone',
            { ignoreColorControls: true }
        );
        this.attachSimpleHighlightTrigger(
            document.querySelector('#finsModal .fin-modal-body') as HTMLElement | null,
            'fins',
            { ignoreColorControls: true }
        );
        this.attachSimpleHighlightTrigger(
            document.querySelector('#engineModal .fin-modal-body') as HTMLElement | null,
            'engine',
            { ignoreColorControls: true }
        );

        // Eski container highlight'ları kaldırıldı - containerlar artık yok
    }

    private attachSimpleHighlightTrigger(
        element: HTMLElement | null,
        highlightId: string | number,
        options: { ignoreColorControls?: boolean } = {}
    ): void {
        if (!element) return;
        const { ignoreColorControls = false } = options;

        element.addEventListener('mouseover', (event) => {
            const target = event.target as HTMLElement | null;
            if (ignoreColorControls && this.isColorSelectionElement(target)) {
                this.clearHighlight();
                return;
            }
            this.applyHighlight(highlightId);
        });

        element.addEventListener('mouseleave', () => {
            this.clearHighlight();
        });
    }

    private attachDelegatedHighlight(
        container: HTMLElement | null,
        childSelector: string,
        idResolver: (element: HTMLElement) => string | number | null,
        options: { ignoreColorControls?: boolean } = {}
    ): void {
        if (!container) return;
        const { ignoreColorControls = false } = options;

        container.addEventListener('mouseover', (event) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;

            if (ignoreColorControls && this.isColorSelectionElement(target)) {
                this.clearHighlight();
                return;
            }

            const triggerElement = target.closest(childSelector) as HTMLElement | null;
            if (!triggerElement) {
                return;
            }

            const highlightId = idResolver(triggerElement);
            if (highlightId === null || highlightId === undefined) {
                return;
            }

            this.applyHighlight(highlightId);
        });

        container.addEventListener('mouseleave', () => {
            this.clearHighlight();
        });
    }

    private isColorSelectionElement(element: HTMLElement | null): boolean {
        if (!element) {
            return false;
        }
        return Boolean(
            element.closest('.color-control') ||
            element.classList.contains('color-picker-input') ||
            element.classList.contains('color-hex-input')
        );
    }

    private applyHighlight(id: string | number): void {
        if (this.highlightedComponentId === id) {
            return;
        }
        this.highlightedComponentId = id;
        this.draw();
    }

    private clearHighlight(): void {
        if (this.highlightedComponentId === null) {
            return;
        }
        this.highlightedComponentId = null;
        this.draw();
    }

    private updateRocketInfo(): void {
        // Tüm body components'lerin uzunluklarını topla
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        
        // Omuzluk artık toplam uzunluğa dahil edilmez, sadece ilk gövde parçasının içine girer
        // Motor gövdenin içinde olduğu için toplam uzunluğa dahil edilmez
        const totalLength = this.noseCone.length + bodyComponentsLength;
        
        // Maksimum genişliği hesapla
        const bodyComponentsMaxWidth = this.bodyComponents.reduce((max, component) => {
            if (component.type === 'bodyTube') {
                return Math.max(max, component.diameter);
            } else if (component.type === 'transition') {
                return Math.max(max, component.fromDiameter, component.toDiameter);
            }
            return max;
        }, 0);
        
        const maxWidth = Math.max(
            this.noseCone.diameter, 
            bodyComponentsMaxWidth,
            this.noseCone.shoulderEnabled ? this.noseCone.shoulderDiameter : 0
        );
        
        const totalLengthElement = document.getElementById('totalLength');
        if (totalLengthElement) {
            // Convert from cm to current unit system
            const totalLengthInM = totalLength / 100; // cm to m
            const convertedLength = this.convertLengthFromMKS(totalLengthInM);
            const unitInfo = this.getUnitSystemInfo();
            totalLengthElement.textContent = `${convertedLength.toFixed(1)} ${unitInfo.lengthSymbol}`;
        }

        const maxWidthElement = document.getElementById('maxWidth');
        if (maxWidthElement) {
            // Convert from cm to current unit system
            const maxWidthInM = maxWidth / 100; // cm to m
            const convertedWidth = this.convertLengthFromMKS(maxWidthInM);
            const unitInfo = this.getUnitSystemInfo();
            maxWidthElement.textContent = `${convertedWidth.toFixed(1)} ${unitInfo.lengthSymbol}`;
        }

        const scaleElement = document.getElementById('scale');
        if (scaleElement) {
            scaleElement.textContent = `1:${(1 / this.scale).toFixed(2)}`;
        }
        
        // Toplam roket özelliklerini güncelle
        this.updateTotalRocketProperties();
    }
    

    private updateTotalRocketProperties(): void {
        // Sıfırdan başlayarak toplam değişkenleri tanımla
        let totalWeight = 0;
        
        // Burun Konisi hesaplaması
        const noseConeVolume = this.calculateNoseConeVolume();
        const noseConeMaterialProps = this.getMaterialProperties(this.noseCone.material);
        const noseConeWeight = noseConeVolume * noseConeMaterialProps.density;
        
        totalWeight += noseConeWeight;
        
        // Gövde Bileşenleri hesaplaması
        this.bodyComponents.forEach(component => {
            let componentVolume = 0;
            if (component.type === 'bodyTube') {
                componentVolume = this.calculateBodyTubeVolume(component);
            } else if (component.type === 'transition') {
                componentVolume = this.calculateTransitionVolume(component);
            }
            
            const componentMaterialProps = this.getMaterialProperties(component.material);
            const componentWeight = componentVolume * componentMaterialProps.density;
            
            totalWeight += componentWeight;
        });
        
        // Finleri ekle
        if (this.finsList.length > 0) {
            this.finsList.forEach(fin => {
                let finArea = 0;
                
                // Özel fin tipi için alan hesaplama
                if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                    // Özel fin alanı: Shoelace formülü ile çokgen alanı hesapla
                    let area = 0;
                    for (let i = 0; i < fin.customPoints.length; i++) {
                        const j = (i + 1) % fin.customPoints.length;
                        area += fin.customPoints[i].x * fin.customPoints[j].y;
                        area -= fin.customPoints[j].x * fin.customPoints[i].y;
                    }
                    finArea = Math.abs(area) / 2; // cm² (koordinatlar zaten cm cinsinden)
                } else {
                    // Trapezoid veya elliptical fin için standart hesaplama
                    finArea = (fin.rootChord + fin.tipChord) / 2 * fin.height;
                }
                
                const finVolumePerFin = finArea * (fin.thickness / 10); // mm'yi cm'ye çevir
                const materialProps = this.getMaterialProperties(fin.material);
                const singleFinWeight = finVolumePerFin * materialProps.density;
                totalWeight += singleFinWeight * fin.count;
            });
        }

        // Engine ağırlığını ekle
        totalWeight += this.engine.totalWeight;
        
        // Internal Components hesaplaması
        this.internalComponents.forEach(component => {
            let componentWeight = 0;
            let componentVolume = 0;
            
            if (component.type === 'avionicsPart' && (component.shape === 'square' || component.shape === 'diamond')) {
                component.shape = 'rectangle';
            }

            if (component.type === 'avionicsPart' && (component.shape === 'square' || component.shape === 'diamond')) {
                component.shape = 'rectangle';
            }

            switch (component.type) {
                case 'innerTube':
                    componentVolume = this.calculateInnerTubeVolume(component);
                    const innerTubeMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * innerTubeMaterialProps.density;
                    break;
                case 'bulkhead':
                    componentVolume = this.calculateBulkheadVolume(component);
                    const bulkheadMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * bulkheadMaterialProps.density;
                    break;
                case 'engineBlock':
                    componentVolume = this.calculateEngineBlockVolume(component);
                    const engineBlockMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * engineBlockMaterialProps.density;
                    break;
                case 'parachute':
                    // Paraşüt: taban kütle + kanopi + taşıyıcı ipler (hacim hesaplanmaz)
                    componentWeight = this.getParachuteTotalMassGrams(component);
                    break;
                case 'shockCord':
                    // Şok kordonu için ağırlık hesaplaması
                    // Varsayılan: Nylon şok kordonu, çap 3mm (0.3cm), yoğunluk 1.15 g/cm³
                    const shockCordLength = component.length || 0; // cm
                    const shockCordDiameter = 0.3; // cm (3mm tipik şok kordonu çapı)
                    const shockCordRadius = shockCordDiameter / 2;
                    componentVolume = Math.PI * shockCordRadius * shockCordRadius * shockCordLength;
                    const shockCordDensity = 1.15; // g/cm³ (Nylon yoğunluğu)
                    componentWeight = componentVolume * shockCordDensity;
                    break;
                case 'massComponent':
                    // Kütle bileşeni için sadece kütle kullanılır (hacim hesaplanmaz)
                    componentWeight = component.mass || 0;
                    break;
                case 'avionicsPart':
                    // Aviyonik parça için ağırlık hesaplaması
                    // Varsayılan: PCB benzeri yapı, kalınlık 0.2cm (2mm), yoğunluk 1.5 g/cm³ (elektronik bileşenler + PCB)
                    const avionicsWidth = component.width || 0; // cm
                    const avionicsHeight = component.height || 0; // cm
                    const avionicsThickness = 0.2; // cm (2mm varsayılan PCB kalınlığı)
                    
                    // Şekle göre alan hesaplama
                    let avionicsArea = 0;
                    if (component.shape === 'rectangle' || component.shape === 'square') {
                        avionicsArea = avionicsWidth * avionicsHeight;
                    } else if (component.shape === 'circle') {
                        const radius = Math.min(avionicsWidth, avionicsHeight) / 2;
                        avionicsArea = Math.PI * radius * radius;
                    } else if (component.shape === 'triangle') {
                        avionicsArea = (avionicsWidth * avionicsHeight) / 2;
                    } else if (component.shape === 'pentagon') {
                        // Düzenli beşgen alanı: (1/4) * √(5(5+2√5)) * a², a = kenar uzunluğu
                        const side = Math.min(avionicsWidth, avionicsHeight);
                        avionicsArea = 0.25 * Math.sqrt(5 * (5 + 2 * Math.sqrt(5))) * side * side;
                    } else if (component.shape === 'hexagon') {
                        // Düzenli altıgen alanı: (3√3/2) * a², a = kenar uzunluğu
                        const side = Math.min(avionicsWidth, avionicsHeight);
                        avionicsArea = (3 * Math.sqrt(3) / 2) * side * side;
                    } else {
                        // Varsayılan: dikdörtgen
                        avionicsArea = avionicsWidth * avionicsHeight;
                    }
                    
                    componentVolume = avionicsArea * avionicsThickness;
                    const avionicsDensity = 1.5; // g/cm³ (PCB + elektronik bileşenler ortalama yoğunluğu)
                    componentWeight = componentVolume * avionicsDensity;
                    break;
            }
            
            totalWeight += componentWeight;
        });
        
        // Genel CD Çarpanı — Cd Analysis modalındaki "Ortalama CD (Subsonic)" ile aynı kaynak
        const cdParams = this.getCdAnalysisParams();
        const cdResults = this.calculateCdAnalysis(cdParams);
        let overallDrag = cdResults.cdSubsonic;
        if (!Number.isFinite(overallDrag) || overallDrag <= 0) {
            overallDrag = this.calculateOverallCD();
        }
        
        // Statik Marj — düşük hız ortalaması (Stability Analysis modal ile aynı)
        const staticMargin = this.getAverageStaticMarginCaliber();
        
        // UI'yi güncelle (ağırlık, CD ve statik marj hemen)
        const unitInfo = this.getUnitSystemInfo();
        // Convert total weight from grams to current unit system
        const totalWeightInKg = totalWeight / 1000; // g to kg
        const convertedTotalWeight = this.convertMassFromMKS(totalWeightInKg);
        document.getElementById('totalWeight').textContent = `${convertedTotalWeight.toFixed(1)} ${unitInfo.massSymbol}`;
        document.getElementById('overallDrag').textContent = `${overallDrag.toFixed(4)}`;
        document.getElementById('staticMargin').textContent = `${staticMargin.toFixed(2)} Caliber`;
        
        // Maksimum hız ve yükseklik hesaplaması - RK4 Trajectory ile aynı hesaplama
        this.updateFlightPerformanceAsync(totalWeight, overallDrag);
    }

    /**
     * Linear interpolation for thrust curve: value at time, or 0 if outside range.
     */
    private linearInterp(time: number, mt: number[], mf: number[]): number {
        if (mt.length === 0 || time < mt[0]) return 0;
        if (time > mt[mt.length - 1]) return 0;
        let i = 0;
        while (i < mt.length - 1 && mt[i + 1] < time) i++;
        if (i >= mt.length - 1) return mf[mt.length - 1];
        const t0 = mt[i], t1 = mt[i + 1], f0 = mf[i], f1 = mf[i + 1];
        return f0 + (f1 - f0) * (time - t0) / (t1 - t0);
    }

    private wrapToPi(a: number): number {
        let x = a;
        while (x > Math.PI) x -= 2 * Math.PI;
        while (x < -Math.PI) x += 2 * Math.PI;
        return x;
    }

    /** Haack (von Kármán) burun CP — MATLAB Barrowman integral (N_pts=200) */
    private haackXcpNoseBarrowman(Lnose: number, Rbody: number): number {
        const N = 200;
        const x_h: number[] = [];
        const y_h: number[] = [];
        for (let i = 0; i < N; i++) {
            const x = (i / (N - 1)) * Lnose;
            x_h.push(x);
            const th = Math.acos(1 - (2 * x) / Lnose);
            const inner = th - Math.sin(2 * th) / 2;
            y_h.push((Rbody / Math.sqrt(Math.PI)) * Math.sqrt(Math.max(0, inner)));
        }
        const dydx: number[] = new Array(N).fill(0);
        for (let i = 1; i < N - 1; i++) {
            dydx[i] = (y_h[i + 1] - y_h[i - 1]) / (x_h[i + 1] - x_h[i - 1]);
        }
        let trapNum = 0;
        let trapDen = 0;
        for (let i = 0; i < N - 1; i++) {
            const dx = x_h[i + 1] - x_h[i];
            const f1 = x_h[i] * dydx[i];
            const f2 = x_h[i + 1] * dydx[i + 1];
            trapNum += 0.5 * (f1 + f2) * dx;
            trapDen += 0.5 * (dydx[i] + dydx[i + 1]) * dx;
        }
        let Xcp = trapNum / (trapDen + 1e-12);
        if (!isFinite(Xcp) || Xcp <= 0 || Xcp >= Lnose) {
            Xcp = 0.42 * Lnose;
        }
        return Xcp;
    }

    /** MATLAB rng(42) benzeri tekrarlanabilir Gaussian (Mulberry32 + Box–Muller) */
    private createSeededGaussianStream(seed: number): { next: () => number; nextRandn: () => number } {
        let s = seed >>> 0;
        const next = (): number => {
            s += 0x6d2b79f5;
            let t = s;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const nextRandn = (): number => {
            const u1 = Math.max(next(), 1e-12);
            const u2 = next();
            return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        };
        return { next, nextRandn };
    }

    /** MATLAB paylaşımındaki burun tipi anahtarları */
    private mapNoseShapeToTrajectoryTip(shape: string): { tip: string; nCustom: number } {
        const s = (shape || '').toLowerCase();
        if (s === 'conical') return { tip: 'conic', nCustom: 0.75 };
        if (s === 'ogive') return { tip: 'ogive', nCustom: 0.75 };
        if (s === 'parabolic') return { tip: 'parabolic', nCustom: 0.75 };
        if (s === 'elliptical') return { tip: 'haack', nCustom: 0.75 };
        if (s === 'custom') return { tip: 'custom', nCustom: 0.75 };
        return { tip: 'ogive', nCustom: 0.75 };
    }

    /**
     * Geometrik I_y (MATLAB compute_Iy): kanat kütleleri tasarımdaki yoğunluk/hacim ile.
     */
    private computeIyTrajectory(
        D: number,
        L: number,
        Ln: number,
        mEmptyKg: number,
        mmTotKg: number,
        xMotorM: number
    ): number {
        const R = D / 2;
        const Lb = Math.max(1e-6, L - Ln);
        const finSets: { m: number; cg: number; Iloc: number }[] = [];
        for (const fin of this.finsList) {
            if (!fin.count || fin.height <= 0) continue;
            let finArea = 0;
            if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                let area = 0;
                for (let k = 0; k < fin.customPoints.length; k++) {
                    const j = (k + 1) % fin.customPoints.length;
                    const pk = fin.customPoints[k] as any;
                    const qj = fin.customPoints[j] as any;
                    const px = Array.isArray(pk) ? pk[0] : pk.x;
                    const py = Array.isArray(pk) ? pk[1] : pk.y;
                    const qx = Array.isArray(qj) ? qj[0] : qj.x;
                    const qy = Array.isArray(qj) ? qj[1] : qj.y;
                    area += px * qy - qx * py;
                }
                finArea = Math.abs(area) / 2;
            } else {
                finArea = ((fin.rootChord + fin.tipChord) / 2) * fin.height;
            }
            const finVolumePerFin = finArea * (fin.thickness / 10);
            const mat = this.getMaterialProperties(fin.material);
            const mFin1Kg = (finVolumePerFin * mat.density) / 1000;
            const mFins = fin.count * mFin1Kg;
            const s = fin.height / 100;
            const cgFinM = this.getFinApproxMassCgStationFromNoseTipCm(fin) / 100;
            const Iloc = fin.count * mFin1Kg * (s * s) / 3;
            finSets.push({ m: mFins, cg: cgFinM, Iloc });
        }

        let mFinSum = 0;
        for (const f of finSets) mFinSum += f.m;
        const mStructNet = Math.max(1e-6, mEmptyKg - mFinSum);
        const mNose = mStructNet * (Ln / L) * 0.5;
        const mBody = mStructNet - mNose;
        const cgBody = Ln + Lb / 2;
        const IBody = mBody * (R * R / 4 + Lb * Lb / 12);
        const cgNose = 0.75 * Ln;
        const INose = mNose * ((3 * R * R) / 20 + (Ln * Ln) / 10);

        const LM = this.engine.length / 1000;
        const RM = (this.engine.diameter / 1000) / 2;
        const IMotor = mmTotKg * (RM * RM / 4 + LM * LM / 12);

        let finMom = 0;
        for (const f of finSets) finMom += f.m * f.cg;
        const mTotalDenom = mEmptyKg + mmTotKg;
        const cgTotal =
            (mBody * cgBody + mNose * cgNose + finMom + mmTotKg * xMotorM) / mTotalDenom;

        let Iy =
            IBody + mBody * Math.pow(cgBody - cgTotal, 2) +
            INose + mNose * Math.pow(cgNose - cgTotal, 2) +
            IMotor + mmTotKg * Math.pow(xMotorM - cgTotal, 2);
        for (const f of finSets) {
            Iy += f.Iloc + f.m * Math.pow(f.cg - cgTotal, 2);
        }
        return Iy;
    }

    /** Motor itki eğrisi — çizimden (itkiEgrisi veya sabit itki). */
    private getMotorThrustCurveForTrajectory(): { motorT: number[]; motorF: number[] } | null {
        const hasCurve = this.engine.itkiEgrisi && this.engine.itkiEgrisi.length >= 1;
        const okMotor =
            this.engine &&
            ((hasCurve && this.engine.itkiEgrisi!.length >= 1) ||
                (this.engine.thrust > 0 && this.engine.burnTime > 0));
        if (!okMotor) return null;

        let motorT: number[];
        let motorF: number[];
        if (hasCurve) {
            const sorted = [...this.engine.itkiEgrisi!].sort((a, b) => a.zaman_s - b.zaman_s);
            motorT = sorted.map(p => p.zaman_s);
            motorF = sorted.map(p => p.itki_N);
            if (motorT[0] > 0) {
                motorT = [0, ...motorT];
                motorF = [0, ...motorF];
            }
            if (motorT.length === 1) {
                const tEnd = this.engine.burnTime > 0 ? this.engine.burnTime : 0.01;
                motorT = [0, tEnd];
                motorF = [motorF[0], 0];
            }
        } else {
            motorT = [0, this.engine.burnTime];
            motorF = [this.engine.thrust, 0];
        }
        return { motorT, motorF };
    }

    /**
     * RK4 yörünge — MATLAB referans; tüm parametreler çizim + fırlatma koşullarından.
     */
    private runTrajectoryRk4(totalWeightG: number): TrajectorySimResult | null {
        const curve = this.getMotorThrustCurveForTrajectory();
        if (!curve) {
            this.trajectoryResult = null;
            this.refreshTrajectorySimulationBindings();
            return null;
        }

        this.ensureActiveFin();
        const lc = this.launchConditions || {
            altitudeGround: 970,
            latitudeDeg: 38.4,
            windSpeedAvg: 2.0,
            windSigma: 0.2,
            turbIntensityPct: 10,
            windDirDeg: 90,
            railLengthCm: 600,
            railAngleDeg: 5
        };

        const motorG = this.engine.totalWeight;
        const mStrG = totalWeightG - motorG;
        if (mStrG <= 1e-6) {
            this.trajectoryResult = null;
            this.refreshTrajectorySimulationBindings();
            return null;
        }

        const meRok = mStrG / 1000;
        const mmTot = motorG / 1000;
        const mfTot = (this.engine.propellantWeight || 0) / 1000;

        const D = (this.bodyComponents.length > 0 ? this.bodyComponents[0].diameter : this.noseCone.diameter) / 100;
        const Ln = this.noseCone.length / 100;
        const LbodyCm = this.bodyComponents.reduce((t, c) => t + c.length, 0);
        const L_total = Ln + LbodyCm / 100;
        if (D <= 0 || L_total <= 0) {
            this.trajectoryResult = null;
            this.refreshTrajectorySimulationBindings();
            return null;
        }

        const A = (Math.PI / 4) * D * D;
        const noseMap = this.mapNoseShapeToTrajectoryTip(this.noseCone.shape);
        const fin = this.fins;
        const xRootLeM = this.getFinRootLeadingEdgeStationFromNoseTipCm(fin) / 100;
        const D_motor = (this.engine.diameter || 0) / 1000;

        const cgTotalCm = this.calculateCG();
        const xMotorCm = this.getEngineCgFromNoseTipCm();
        const cgFullM = cgTotalCm / 100;
        const xMotorM = xMotorCm / 100;
        const cgEmptyM = ((totalWeightG * cgTotalCm - motorG * xMotorCm) / mStrG) / 100;

        const Iy0 = this.computeIyTrajectory(D, L_total, Ln, meRok, mmTot, xMotorM);

        const rocket = {
            D,
            L_total,
            A_ref: A,
            rail_L: lc.railLengthCm / 100,
            D_motor: D_motor > 0 ? D_motor : D * 0.5,
            Isp: 200,
            nose: { L: Ln, tip: noseMap.tip, n_custom: noseMap.nCustom },
            fins: {
                n: fin.count || 0,
                s: (fin.height || 0) / 100,
                cr: (fin.rootChord || 0) / 100,
                ct: (fin.tipChord || 0) / 100,
                sweep_L: (fin.sweepLength || 0) / 100,
                t: (fin.thickness || 0) / 1000,
                x_root_le: xRootLeM
            },
            cg_empty_pos: cgEmptyM,
            x_motor_cg: xMotorM,
            cg_full_target: cgFullM
        };

        this.trajectoryResult = runTrajectoryRk4Simulation({
            launch: lc,
            rocket,
            m_empty_kg: meRok,
            m_motor_total_kg: mmTot,
            m_fuel_kg: mfTot,
            motorT: curve.motorT,
            motorF: curve.motorF,
            Iy0,
            rngSeed: 42
        });
        this.refreshTrajectorySimulationBindings();
        return this.trajectoryResult;
    }


    // Async flight performance calculation using RK4 trajectory (MATLAB logic)
    private async updateFlightPerformanceAsync(totalWeightG: number, _overallDrag: number): Promise<void> {
        const res = this.runTrajectoryRk4(totalWeightG);
        const unitInfo = this.getUnitSystemInfo();
        const maxVelEl = document.getElementById('maxVelocity');
        const maxAltEl = document.getElementById('maxAltitude');
        if (res && maxVelEl && maxAltEl) {
            const u = this.getCurrentUnitSystem();
            let velStr: string;
            let altStr: string;
            // IPS: geleneksel ft/s ve ft (diğer IPS alanlarıyla uyum)
            if (u === 'IPS') {
                velStr = `${(res.maxVelocity * 3.28084).toFixed(1)} ft/s`;
                altStr = `${(res.apogee * 3.28084).toFixed(0)} ft`;
            } else {
                const vConv = this.unitSystemService.convertVelocityFromMKS(res.maxVelocity, u);
                const altConv = this.convertLengthFromMKS(res.apogee);
                velStr = `${vConv.toFixed(1)} ${unitInfo.velocitySymbol}`;
                altStr =
                    u === 'MMGS'
                        ? `${Math.round(altConv)} ${unitInfo.lengthSymbol}`
                        : `${altConv.toFixed(0)} ${unitInfo.lengthSymbol}`;
            }
            maxVelEl.textContent = velStr;
            maxAltEl.textContent = altStr;
        } else if (maxVelEl && maxAltEl) {
            maxVelEl.textContent = `0 ${unitInfo.velocitySymbol}`;
            maxAltEl.textContent = `0 ${unitInfo.lengthSymbol}`;
        }
    }
    
    // Calculate flight performance (max velocity and altitude) - uses same physics as Trajectory Analysis
    private calculateFlightPerformance(totalWeightG: number, cd: number): { maxVelocity: number; maxAltitude: number } {
        // Check if we have valid engine parameters
        if (!this.engine || this.engine.thrust <= 0 || this.engine.burnTime <= 0) {
            return { maxVelocity: 0, maxAltitude: 0 };
        }
        
        // Convert weight from grams to kg
        const totalWeightKg = totalWeightG / 1000;
        const propellantWeightKg = (this.engine.propellantWeight || 0) / 1000;
        const dryWeightKg = Math.max(0.001, totalWeightKg - propellantWeightKg);
        
        // Get rocket diameter
        let rocketDiameterM = this.noseCone.diameter / 100; // cm to m
        if (this.bodyComponents.length > 0) {
            rocketDiameterM = this.bodyComponents[0].diameter / 100;
        }
        
        // Validate dimensions
        if (rocketDiameterM <= 0) {
            return { maxVelocity: 0, maxAltitude: 0 };
        }
        
        // Constants
        const g0 = 9.80665; // m/s²
        const referenceArea = Math.PI * Math.pow(rocketDiameterM / 2, 2); // m²
        
        // Motor parameters
        const thrust = this.engine.thrust; // N
        const burnTime = this.engine.burnTime; // s
        
        // Launch parameters (vertical launch assumption for quick estimate)
        const launchAngle = 85 * Math.PI / 180; // 85 degrees from horizontal
        
        // Initial conditions
        let vx = 0; // horizontal velocity m/s
        let vz = 0; // vertical velocity m/s
        let altitude = 0; // m
        let horizontal = 0; // m
        let mass = totalWeightKg; // kg
        let maxVelocity = 0;
        let maxAltitude = 0;
        
        // Time step for simulation
        const dt = 0.02; // s
        const maxTime = 120; // s
        let time = 0;
        
        // Thrust direction (fixed for simplicity)
        const thrustDirX = Math.cos(launchAngle);
        const thrustDirZ = Math.sin(launchAngle);
        
        // Simulate flight using same physics as Trajectory Analysis
        while (time < maxTime) {
            // Mass change during burn
            if (time <= burnTime && propellantWeightKg > 0) {
                mass = totalWeightKg - propellantWeightKg * (time / burnTime);
                mass = Math.max(dryWeightKg, mass);
            } else {
                mass = dryWeightKg;
            }
            
            // Get atmospheric properties using ISA model
            const [rho, , , speedOfSound] = this.isaTroposphere(altitude);
            
            // Current speed and Mach number
            const speed = Math.sqrt(vx * vx + vz * vz);
            const mach = Math.min(speed / speedOfSound, 10);
            
            // Mach-corrected drag coefficient
            const cdMach = this.machDragCorrection(cd, mach);
            
            // Thrust force
            const thrustMag = (time <= burnTime) ? thrust : 0;
            const thrustX = thrustMag * thrustDirX;
            const thrustZ = thrustMag * thrustDirZ;
            
            // Drag force (opposes velocity)
            let dragX = 0, dragZ = 0;
            if (speed > 0) {
                const dragMag = 0.5 * rho * speed * speed * cdMach * referenceArea;
                dragX = -dragMag * (vx / speed);
                dragZ = -dragMag * (vz / speed);
            }
            
            // Gravity force
            const gravityZ = -g0 * mass;
            
            // Net acceleration
            const ax = (thrustX + dragX) / mass;
            const az = (thrustZ + dragZ + gravityZ) / mass;
            
            // Update velocity (Euler integration)
            vx += ax * dt;
            vz += az * dt;
            
            // Update position
            horizontal += vx * dt;
            altitude += vz * dt;
            
            // Track maximums
            const currentSpeed = Math.sqrt(vx * vx + vz * vz);
            if (currentSpeed > maxVelocity) {
                maxVelocity = currentSpeed;
            }
            if (altitude > maxAltitude) {
                maxAltitude = altitude;
            }
            
            // Stop at apogee (vertical velocity becomes negative after climbing)
            if (vz <= 0 && altitude > 0.1 && time > 0.5) {
                break;
            }
            
            // Safety: stop if below ground
            if (altitude < 0) {
                break;
            }
            
            time += dt;
        }
        
        return {
            maxVelocity: maxVelocity,
            maxAltitude: maxAltitude
        };
    }

    /**
     * ISA Troposphere atmospheric model
     */
    private isaTroposphere(h: number): [number, number, number, number] {
        const T0 = 288.15;
        const P0 = 101325;
        const L = 0.0065;
        const R = 287.05;
        const g = 9.81;
        h = Math.max(0, h);
        
        const T = T0 - L * h;
        const P = P0 * Math.pow(T / T0, g / (R * L));
        const rho = P / (R * T);
        const a = Math.sqrt(1.4 * R * T);
        
        return [rho, P, T, a];
    }

    /**
     * Mach drag correction (transonic model)
     */
    private machDragCorrection(Cd0: number, M: number): number {
        if (M < 0.8) {
            return Cd0;
        } else if (M <= 1.2) {
            return Cd0 + 0.25 * (M - 0.8) / 0.4;
        } else {
            return Cd0 + 0.25;
        }
    }

    // Material properties database
    private getMaterialProperties(material: string): CustomMaterial {
        const properties: { [key: string]: CustomMaterial } = {
            'plastic': { 
                name: 'ABS Plastik',
                density: 1.05, // g/cm³ - ABS: 1.0-1.1 g/cm³, ortalama 1.05
                yieldStrength: 40, // MPa - ABS yield strength
                tensileStrength: 40, // MPa - ABS tensile strength
                compressiveStrength: 45, // MPa - ABS compressive strength
                youngModulus: 2.3, // GPa - ABS Young's modulus
                shearModulus: 0.8, // GPa - ABS shear modulus
                poissonRatio: 0.35 // ABS Poisson's ratio
            },
            'aluminum': { 
                name: 'Alüminyum',
                density: 2.70, // g/cm³ - Alüminyum: 2.70 g/cm³
                yieldStrength: 275, // MPa - 6061-T6 aluminum yield strength
                tensileStrength: 310, // MPa - 6061-T6 aluminum tensile strength
                compressiveStrength: 310, // MPa - Aluminum compressive strength (similar to tensile)
                youngModulus: 69, // GPa - Aluminum Young's modulus
                shearModulus: 26, // GPa - Aluminum shear modulus
                poissonRatio: 0.33 // Aluminum Poisson's ratio
            },
            'carbon': { 
                name: 'Karbon Fiber',
                density: 1.78, // g/cm³ - Karbon fiber: ~1.78 g/cm³
                yieldStrength: 600, // MPa - Carbon fiber yield strength (approximate)
                tensileStrength: 600, // MPa - Carbon fiber tensile strength (typical)
                compressiveStrength: 570, // MPa - Carbon fiber compressive strength
                youngModulus: 70, // GPa - Carbon fiber Young's modulus (typical)
                shearModulus: 5, // GPa - Carbon fiber shear modulus
                poissonRatio: 0.3 // Carbon fiber Poisson's ratio
            },
            'fiberglass': { 
                name: 'Fiberglass',
                density: 1.80, // g/cm³ - Fiberglass: 1.7-1.9 g/cm³, ortalama 1.80
                yieldStrength: 70, // MPa - Fiberglass yield strength
                tensileStrength: 70, // MPa - Fiberglass tensile strength
                compressiveStrength: 140, // MPa - Fiberglass compressive strength
                youngModulus: 17, // GPa - Fiberglass Young's modulus
                shearModulus: 7, // GPa - Fiberglass shear modulus
                poissonRatio: 0.25 // Fiberglass Poisson's ratio
            },
            'cardboard': {
                name: 'Karton',
                density: 0.69, // g/cm³ - Cardboard density
                yieldStrength: 2, // MPa - Cardboard yield strength
                tensileStrength: 2, // MPa - Cardboard tensile strength
                compressiveStrength: 4, // MPa - Cardboard compressive strength
                youngModulus: 0.5, // GPa - Cardboard Young's modulus
                shearModulus: 0.2, // GPa - Cardboard shear modulus
                poissonRatio: 0.25 // Cardboard Poisson's ratio
            },
            'foam': { 
                name: 'Köpük',
                density: 0.1, // g/cm³ - Köpük: değişken, genellikle 0.05-0.2 g/cm³
                yieldStrength: 0.5, // MPa - Foam yield strength
                tensileStrength: 0.5, // MPa - Foam tensile strength
                compressiveStrength: 0.3, // MPa - Foam compressive strength
                youngModulus: 0.05, // GPa - Foam Young's modulus
                shearModulus: 0.02, // GPa - Foam shear modulus
                poissonRatio: 0.1 // Foam Poisson's ratio
            }
        };
        
        // Önce varsayılan malzemelerde ara
        if (properties[material]) {
            return properties[material];
        }
        
        // Sonra özel malzemelerde ara
        if (this.customMaterials[material]) {
            return this.customMaterials[material];
        }
        
        // Hiçbiri bulunamazsa varsayılan plastik döndür
        return properties['plastic'];
    }

    // Surface finish properties database
    private getFinishProperties(finish: string): { dragMultiplier: number } {
        const properties = {
            'smooth': { dragMultiplier: 1.0, name: 'Pürüzsüz', description: 'Temel (En Düşük Sürtünme)' },
            'sanded': { dragMultiplier: 1.05, name: 'Zımparalı', description: 'Hafif Sürtünme Artışı' },
            'rough': { dragMultiplier: 1.15, name: 'Pürüzlü/Boyasız', description: 'Belirgin Sürtünme Artışı' }
        };
        return properties[finish] || properties['smooth'];
    }

    // Calculate overall CD using the same method as cd-calculator page
    private calculateOverallCD(): number {
        // Get rocket dimensions (convert from cm to m)
        // cd-calculator uses rocketLength as total length (nose + body)
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        const rocketLength = (this.noseCone.length + bodyComponentsLength) / 100; // cm to m (total length)
        const noseLength = this.noseCone.length / 100; // cm to m
        
        // Get rocket diameter - use maximum diameter from body components or nose cone
        // For transitions, use the larger of fromDiameter and toDiameter
        let maxBodyDiameter = 0;
        this.bodyComponents.forEach(component => {
            if (component.type === 'bodyTube') {
                maxBodyDiameter = Math.max(maxBodyDiameter, component.diameter);
            } else if (component.type === 'transition') {
                // Transition has fromDiameter and toDiameter properties
                const comp = component as any;
                const fromD = comp.fromDiameter || component.diameter || 0;
                const toD = comp.toDiameter || component.diameter || 0;
                maxBodyDiameter = Math.max(maxBodyDiameter, fromD, toD);
            } else {
                maxBodyDiameter = Math.max(maxBodyDiameter, component.diameter || 0);
            }
        });
        
        // Use the maximum diameter found, or nose cone diameter if no body components
        const rocketDiameter = Math.max(
            maxBodyDiameter > 0 ? maxBodyDiameter / 100 : 0,
            this.noseCone.diameter / 100
        ); // cm to m
        
        // Ensure we have valid dimensions
        if (rocketLength <= 0 || rocketDiameter <= 0) {
            return 0.3; // Default CD if dimensions are invalid
        }
        
        // Get fin parameters
        this.ensureActiveFin();
        // finLength in cd-calculator is the span (height in rocket-designer)
        const finLength = this.fins.height / 100; // cm to m (span)
        // finWidth in cd-calculator is the chord - use average of root and tip chord
        const finWidth = ((this.fins.rootChord + this.fins.tipChord) / 2) / 100; // cm to m (average chord)
        const numberOfFins = this.fins.count || 0;
        const finEfficiency = 0.8; // Default fin efficiency (same as cd-calculator)
        
        // Calculate reference area (cross-sectional area)
        const rocketRadius = rocketDiameter / 2;
        const referenceArea = Math.PI * rocketRadius * rocketRadius;
        
        // Calculate fin aspect ratio (same formula as cd-calculator)
        // AR = (2 * span)^2 / (2 * chord * span) = 2 * span / chord
        // Avoid division by zero
        let finAspectRatio = 0;
        if (finWidth > 0 && finLength > 0) {
            finAspectRatio = (2 * finLength) * (2 * finLength) / (2 * finWidth * finLength);
        }
        
        // Use a representative Mach number (subsonic, Mach 0.5) for static calculation
        const mach = 0.5;
        
        // Body drag (same as cd-calculator)
        // cd-calculator uses total rocketLength for body drag calculation
        const cfBody = 0.004;
        const wetAreaBody = Math.PI * rocketDiameter * rocketLength;
        const cdBody = cfBody * (wetAreaBody / referenceArea);
        
        // Fin parasitic drag (same as cd-calculator)
        // Only calculate if fins exist
        let cdFinParasitic = 0;
        if (numberOfFins > 0 && finLength > 0 && finWidth > 0) {
            const wetAreaFin = numberOfFins * 2 * finLength * finWidth;
            cdFinParasitic = 0.7 * cfBody * (wetAreaFin / referenceArea);
        }
        
        // Fin induced drag (same as cd-calculator)
        // Only calculate if fins exist
        let cdFinInduced = 0;
        if (numberOfFins > 0 && finAspectRatio > 0) {
            const clFin = 0.2;
            cdFinInduced = (clFin * clFin) / (Math.PI * finAspectRatio * finEfficiency);
        }
        
        // Detailed nose cone drag calculation based on ALL geometric properties and shape
        // Calculate fineness ratio (L/D) - critical parameter for nose drag
        const noseLengthM = noseLength; // Already in meters
        const noseDiameterM = this.noseCone.diameter / 100; // Convert cm to m
        const finenessRatio = noseDiameterM > 0 ? noseLengthM / noseDiameterM : 1.0;
        
        // Get nose cone shape and geometric properties
        const noseShape = this.noseCone.shape || 'conical';
        const tipRadiusM = (this.noseCone.tipRadius || 0) / 1000; // Convert mm to m
        const tipRadiusRatio = noseDiameterM > 0 ? tipRadiusM / (noseDiameterM / 2) : 0; // Tip radius relative to base radius
        
        // Calculate nose drag coefficient based on shape, fineness ratio, tip radius, and Mach number
        // Using detailed aerodynamic formulas for each specific nose cone type
        let cdNose = 0;
        
        if (noseShape === 'conical') {
            // CONICAL nose cone - simplest shape, higher drag
            // Tip radius effect: rounded tip reduces drag
            const tipCorrection = 1.0 - (0.15 * Math.min(1.0, tipRadiusRatio));
            
            if (mach < 0.8) {
                // Subsonic: CD decreases with increasing fineness ratio
                const baseCd = 0.5 / (1 + 0.5 * finenessRatio);
                cdNose = baseCd * tipCorrection;
                cdNose = Math.max(0.02, Math.min(0.15, cdNose));
            } else if (mach <= 1.2) {
                // Transonic: rapid increase
                const subsonicCd = (0.5 / (1 + 0.5 * finenessRatio)) * tipCorrection;
                const supersonicCd = (0.12 + 0.02 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                const transonicFactor = (mach - 0.8) / 0.4;
                cdNose = subsonicCd + (supersonicCd - subsonicCd) * transonicFactor;
            } else {
                // Supersonic
                cdNose = (0.12 + 0.02 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                cdNose = Math.max(0.10, Math.min(0.15, cdNose));
            }
        } else if (noseShape === 'ogive') {
            // OGIVE (tangent ogive) - efficient shape, smooth curve
            // Ogive is more efficient than conical, especially at high speeds
            const tipCorrection = 1.0 - (0.10 * Math.min(1.0, tipRadiusRatio));
            
            if (mach < 0.8) {
                // Subsonic: lower drag than conical
                const baseCd = 0.3 / (1 + 0.6 * finenessRatio);
                cdNose = baseCd * tipCorrection;
                cdNose = Math.max(0.015, Math.min(0.12, cdNose));
            } else if (mach <= 1.2) {
                // Transonic
                const subsonicCd = (0.3 / (1 + 0.6 * finenessRatio)) * tipCorrection;
                const supersonicCd = (0.10 + 0.015 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                const transonicFactor = (mach - 0.8) / 0.4;
                cdNose = subsonicCd + (supersonicCd - subsonicCd) * transonicFactor;
            } else {
                // Supersonic
                cdNose = (0.10 + 0.015 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                cdNose = Math.max(0.08, Math.min(0.12, cdNose));
            }
        } else if (noseShape === 'elliptical') {
            // ELLIPTICAL - most efficient shape, lowest drag
            // Elliptical has the best subsonic performance
            const tipCorrection = 1.0 - (0.08 * Math.min(1.0, tipRadiusRatio));
            
            if (mach < 0.8) {
                // Subsonic: lowest drag of all shapes
                const baseCd = 0.2 / (1 + 0.7 * finenessRatio);
                cdNose = baseCd * tipCorrection;
                cdNose = Math.max(0.01, Math.min(0.10, cdNose));
            } else if (mach <= 1.2) {
                // Transonic
                const subsonicCd = (0.2 / (1 + 0.7 * finenessRatio)) * tipCorrection;
                const supersonicCd = (0.09 + 0.01 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                const transonicFactor = (mach - 0.8) / 0.4;
                cdNose = subsonicCd + (supersonicCd - subsonicCd) * transonicFactor;
            } else {
                // Supersonic
                cdNose = (0.09 + 0.01 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                cdNose = Math.max(0.07, Math.min(0.11, cdNose));
            }
        } else if (noseShape === 'parabolic') {
            // PARABOLIC - similar to ogive but with different curve
            const tipCorrection = 1.0 - (0.12 * Math.min(1.0, tipRadiusRatio));
            
            if (mach < 0.8) {
                // Subsonic
                const baseCd = 0.35 / (1 + 0.55 * finenessRatio);
                cdNose = baseCd * tipCorrection;
                cdNose = Math.max(0.018, Math.min(0.13, cdNose));
            } else if (mach <= 1.2) {
                // Transonic
                const subsonicCd = (0.35 / (1 + 0.55 * finenessRatio)) * tipCorrection;
                const supersonicCd = (0.11 + 0.018 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                const transonicFactor = (mach - 0.8) / 0.4;
                cdNose = subsonicCd + (supersonicCd - subsonicCd) * transonicFactor;
            } else {
                // Supersonic
                cdNose = (0.11 + 0.018 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                cdNose = Math.max(0.09, Math.min(0.13, cdNose));
            }
        } else if (noseShape === 'haack') {
            // HAACK SERIES - optimized for supersonic flight
            // Haack series (LV-Haack, Von Karman) are theoretically optimal
            const tipCorrection = 1.0 - (0.05 * Math.min(1.0, tipRadiusRatio));
            
            if (mach < 0.8) {
                // Subsonic: similar to ogive
                const baseCd = 0.28 / (1 + 0.65 * finenessRatio);
                cdNose = baseCd * tipCorrection;
                cdNose = Math.max(0.014, Math.min(0.11, cdNose));
            } else if (mach <= 1.2) {
                // Transonic
                const subsonicCd = (0.28 / (1 + 0.65 * finenessRatio)) * tipCorrection;
                const supersonicCd = (0.095 + 0.012 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                const transonicFactor = (mach - 0.8) / 0.4;
                cdNose = subsonicCd + (supersonicCd - subsonicCd) * transonicFactor;
            } else {
                // Supersonic: Haack is optimal here
                cdNose = (0.095 + 0.012 * (1 / Math.max(1, finenessRatio))) * tipCorrection;
                cdNose = Math.max(0.075, Math.min(0.11, cdNose));
            }
        } else {
            // Default/Unknown shape: use conical as fallback
            const baseCd = 0.5 / (1 + 0.5 * finenessRatio);
            cdNose = Math.max(0.02, Math.min(0.15, baseCd));
        }
        
        // Apply aerodynamic optimization if enabled (10% reduction)
        if (this.noseCone.aerodynamic) {
            cdNose *= 0.9;
        }
        
        // Shoulder effect: shoulder can slightly increase drag due to step
        if (this.noseCone.shoulderEnabled && this.noseCone.shoulderLength > 0) {
            const shoulderStep = Math.abs(this.noseCone.diameter - this.noseCone.shoulderDiameter) / this.noseCone.diameter;
            if (shoulderStep > 0.01) { // Only if significant step
                cdNose *= (1.0 + 0.02 * shoulderStep); // Small increase for step
            }
        }
        
        // Ensure CD is within reasonable bounds
        cdNose = Math.max(0.01, Math.min(0.20, cdNose));
        
        // Wave drag (same as cd-calculator)
        const cdWave = (mach > 0.8) ? 0.01 * Math.pow(mach - 0.8, 2) : 0;
        
        // Base drag (same as cd-calculator)
        const cdBase = 0.02;
        
        // Total CD (same as cd-calculator)
        let cdTotal = cdBody + cdFinParasitic + cdFinInduced + cdNose + cdWave + cdBase;
        cdTotal = Math.min(Math.max(cdTotal, 0.2), 0.5);
        
        return cdTotal;
    }

    // Calculate nose cone volume
    private calculateNoseConeVolume(): number {
        const radius = this.noseCone.diameter / 2; // cm
        const length = this.noseCone.length; // cm
        const wallThickness = this.noseCone.wallThickness / 10; // mm to cm
        
        let volume = 0;
        
        if (this.noseCone.internalStructure === 'solid') {
            // For solid structure, calculate only outer volume (no wall thickness consideration)
            if (this.noseCone.shape === 'conical') {
                volume = (1/3) * Math.PI * radius * radius * length;
            } else if (this.noseCone.shape === 'ogive') {
                volume = 0.5 * Math.PI * radius * radius * length;
            } else {
                // Default to conical for other shapes
                volume = (1/3) * Math.PI * radius * radius * length;
            }
        } else {
            // For hollow structure, use wall thickness calculation
            if (this.noseCone.shape === 'conical') {
                // Conical volume: V = (1/3) * π * r² * h
                const outerVolume = (1/3) * Math.PI * radius * radius * length;
                const innerRadius = Math.max(0, radius - wallThickness);
                const innerVolume = (1/3) * Math.PI * innerRadius * innerRadius * length;
                volume = outerVolume - innerVolume;
            } else if (this.noseCone.shape === 'ogive') {
                // Ogive volume approximation
                const outerVolume = 0.5 * Math.PI * radius * radius * length;
                const innerRadius = Math.max(0, radius - wallThickness);
                const innerVolume = 0.5 * Math.PI * innerRadius * innerRadius * length;
                volume = outerVolume - innerVolume;
            } else {
                // Default to conical for other shapes
                const outerVolume = (1/3) * Math.PI * radius * radius * length;
                const innerRadius = Math.max(0, radius - wallThickness);
                const innerVolume = (1/3) * Math.PI * innerRadius * innerRadius * length;
                volume = outerVolume - innerVolume;
            }
        }
        
        // Add shoulder volume if enabled
        if (this.noseCone.shoulderEnabled) {
            const shoulderRadius = this.noseCone.shoulderDiameter / 2;
            const shoulderLength = this.noseCone.shoulderLength;
            const shoulderWallThickness = this.noseCone.shoulderThickness / 10;
            
            const outerShoulderVolume = Math.PI * shoulderRadius * shoulderRadius * shoulderLength;
            const innerShoulderRadius = Math.max(0, shoulderRadius - shoulderWallThickness);
            const innerShoulderVolume = Math.PI * innerShoulderRadius * innerShoulderRadius * shoulderLength;
            
            volume += outerShoulderVolume - innerShoulderVolume;
        }
        
        return Math.max(0, volume);
    }

    private updateNoseConeProperties(): void {
        const volume = this.calculateNoseConeVolume();
        const materialProps = this.getMaterialProperties(this.noseCone.material);
        const finishProps = this.getFinishProperties(this.noseCone.finish);
        const weight = volume * materialProps.density; // grams
        
        // Apply aerodynamic optimization if enabled
        let dragMultiplier = finishProps.dragMultiplier;
        if (this.noseCone.aerodynamic) {
            dragMultiplier *= 0.9; // 10% reduction
        }
        
        // Convert weight from g to current unit system (g -> kg -> current)
        const weightInKg = weight / 1000; // g to kg
        const convertedWeight = this.convertMassFromMKS(weightInKg);
        const unitInfo = this.getUnitSystemInfo();
        document.getElementById('noseConeWeight').textContent = `${convertedWeight.toFixed(1)} ${unitInfo.massSymbol}`;
        
        // Convert volume from cm³ to current unit system
        const volumeInM3 = volume / 1000000; // cm³ to m³
        const convertedVolume = this.convertLengthFromMKS(Math.cbrt(volumeInM3)); // Convert cube root
        const volumeInCurrentUnit = Math.pow(convertedVolume, 3);
        document.getElementById('noseConeVolume').textContent = `${volumeInCurrentUnit.toFixed(1)} ${unitInfo.lengthSymbol}³`;
        
        // Convert density from g/cm³ to current unit system
        const densityInKgM3 = materialProps.density * 1000; // g/cm³ to kg/m³
        const convertedDensity = this.unitSystemService.convertDensityFromMKS(densityInKgM3, this.getCurrentUnitSystem());
        document.getElementById('noseConeDensity').textContent = `${convertedDensity.toFixed(2)} ${unitInfo.densitySymbol}`;
        document.getElementById('noseConeDrag').textContent = `${dragMultiplier.toFixed(2)}`;
        
        // Toplam roket özelliklerini güncelle
        this.updateTotalRocketProperties();
    }

    private updateFinsProperties(): void {
        this.ensureActiveFin();

        // Fin alanı hesaplaması (trapezoid alan formülü)
        const finArea = (this.fins.rootChord + this.fins.tipChord) / 2 * this.fins.height;
        const finVolume = finArea * (this.fins.thickness / 10); // mm'yi cm'ye çevir
        const materialProps = this.getMaterialProperties(this.fins.material);
        const singleFinWeight = finVolume * materialProps.density;
        const totalFinsWeight = singleFinWeight * this.fins.count;

        // Convert area from cm² to current unit system
        const finAreaInM2 = finArea / 10000; // cm² to m²
        const convertedArea = this.unitSystemService.convertAreaFromMKS(finAreaInM2, this.getCurrentUnitSystem());
        const unitInfo = this.getUnitSystemInfo();
        document.getElementById('finSurfaceArea').textContent = `${convertedArea.toFixed(1)} ${unitInfo.areaSymbol}`;
        
        // Convert weight from g to current unit system
        const totalFinsWeightInKg = totalFinsWeight / 1000; // g to kg
        const convertedFinsWeight = this.convertMassFromMKS(totalFinsWeightInKg);
        document.getElementById('finsTotalWeight').textContent = `${convertedFinsWeight.toFixed(1)} ${unitInfo.massSymbol}`;

        this.updateTotalRocketProperties(); // Roketin genel özelliklerini güncelle
    }

    private updateEngineProperties(): void {
        // Hesaplanan özellikler
        const totalImpulse = this.engine.thrust * this.engine.burnTime; // Ns
        const thrustToWeight = this.engine.thrust / (this.engine.totalWeight / 1000 * 9.81); // Ağırlığı kg'ye çevir ve g'ye böl

        // HTML'deki hesaplanan değerleri güncelle
        document.getElementById('engineTotalImpulseDisplay').textContent = `${totalImpulse.toFixed(2)} Ns`;
        document.getElementById('engineThrustToWeight').textContent = `${thrustToWeight.toFixed(2)}`;

        this.updateTotalRocketProperties(); // Roketin genel özelliklerini güncelle
    }

    // Calculate body tube volume
    private calculateBodyTubeVolume(component: any): number {
        const radius = component.diameter / 2; // cm
        const length = component.length; // cm
        const wallThickness = component.wallThickness / 10; // mm to cm
        
        // İçi boş silindir hacmi: Dış hacim - İç hacim
        const outerRadius = radius;
        const innerRadius = Math.max(0, radius - wallThickness);
        
        const outerVolume = Math.PI * outerRadius * outerRadius * length;
        const innerVolume = Math.PI * innerRadius * innerRadius * length;
        
        const volume = outerVolume - innerVolume;
        
        return Math.max(0, volume);
    }

    // Calculate transition volume
    private calculateTransitionVolume(component: any): number {
        const length = component.length; // cm
        const fromRadius = component.fromDiameter / 2; // cm
        const toRadius = component.toDiameter / 2; // cm
        const wallThickness = component.wallThickness / 10; // mm to cm
        
        // Transition volume as truncated cone
        const outerVolume = (1/3) * Math.PI * length * (fromRadius * fromRadius + fromRadius * toRadius + toRadius * toRadius);
        const innerFromRadius = Math.max(0, fromRadius - wallThickness);
        const innerToRadius = Math.max(0, toRadius - wallThickness);
        const innerVolume = (1/3) * Math.PI * length * (innerFromRadius * innerFromRadius + innerFromRadius * innerToRadius + innerToRadius * innerToRadius);
        
        const volume = outerVolume - innerVolume;
        
        return Math.max(0, volume);
    }

    // Internal Components volume calculations
    private calculateInnerTubeVolume(component: any): number {
        const radius = component.outerDiameter / 2; // cm
        const length = component.length; // cm
        const wallThickness = component.wallThickness / 10; // mm to cm
        
        // İçi boş silindir hacmi: Dış hacim - İç hacim
        const outerRadius = radius;
        const innerRadius = Math.max(0, radius - wallThickness);
        
        const outerVolume = Math.PI * outerRadius * outerRadius * length;
        const innerVolume = Math.PI * innerRadius * innerRadius * length;
        
        const volume = outerVolume - innerVolume;
        
        return Math.max(0, volume);
    }

    private calculateBulkheadVolume(component: any): number {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
        if (!parentBodyTube) return 0;

        const outerDiameter = component.outerDiameter || parentBodyTube.diameter;
        const innerDiameter = component.innerDiameter || 0;
        const outerRadius = outerDiameter / 2; // cm
        const innerRadius = innerDiameter / 2; // cm
        const thickness = component.thickness / 10; // mm to cm
        
        // Halka şeklinde bölme hacmi (dış çap - iç çap)
        const volume = Math.PI * (outerRadius * outerRadius - innerRadius * innerRadius) * thickness;
        
        return volume;
    }

    private calculateEngineBlockVolume(component: any): number {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
        if (!parentBodyTube) return 0;

        const outerDiameter = component.outerDiameter || parentBodyTube.diameter;
        const innerDiameter = component.innerDiameter || 0;
        const outerRadius = outerDiameter / 2; // cm
        const innerRadius = innerDiameter / 2; // cm
        const thickness = component.thickness / 10; // mm to cm
        
        // Halka şeklinde motor bloğu hacmi (dış çap - iç çap)
        const volume = Math.PI * (outerRadius * outerRadius - innerRadius * innerRadius) * thickness;
        
        return volume;
    }

    private updateAllBodyComponents(): void {
        this.bodyComponents.forEach(component => {
            this.updateBodyComponentProperties(component);
        });
    }

    private updateBodyComponentProperties(component: any): void {
        let volume = 0;
        if (component.type === 'bodyTube') {
            volume = this.calculateBodyTubeVolume(component);
        } else if (component.type === 'transition') {
            volume = this.calculateTransitionVolume(component);
        }
        
        const materialProps = this.getMaterialProperties(component.material);
        const weight = volume * materialProps.density; // grams
        
        // Update UI elements for this component
        const componentElement = document.querySelector(`[data-component-id="${component.id}"]`);
        if (componentElement) {
            const weightElement = componentElement.querySelector('.component-weight');
            const volumeElement = componentElement.querySelector('.component-volume');
            const densityElement = componentElement.querySelector('.component-density');
            
            const unitInfo = this.getUnitSystemInfo();
            
            // Convert weight from g to current unit system
            if (weightElement) {
                const weightInKg = weight / 1000; // g to kg
                const convertedWeight = this.convertMassFromMKS(weightInKg);
                weightElement.textContent = `${convertedWeight.toFixed(1)} ${unitInfo.massSymbol}`;
            }
            
            // Convert volume from cm³ to current unit system
            if (volumeElement) {
                const volumeInM3 = volume / 1000000; // cm³ to m³
                const convertedVolume = this.convertLengthFromMKS(Math.cbrt(volumeInM3)); // Convert cube root
                const volumeInCurrentUnit = Math.pow(convertedVolume, 3);
                volumeElement.textContent = `${volumeInCurrentUnit.toFixed(1)} ${unitInfo.lengthSymbol}³`;
            }
            
            // Convert density from g/cm³ to current unit system
            if (densityElement) {
                const densityInKgM3 = materialProps.density * 1000; // g/cm³ to kg/m³
                const convertedDensity = this.unitSystemService.convertDensityFromMKS(densityInKgM3, this.getCurrentUnitSystem());
                densityElement.textContent = `${convertedDensity.toFixed(2)} ${unitInfo.densitySymbol}`;
            }
        }
        
        // Toplam roket özelliklerini güncelle
        this.updateTotalRocketProperties();
    }

    // Dinamik arayüz yönetimi fonksiyonları
    private addBodyTube(): void {
        // Akıllı çap belirleme: Bir önceki bileşenin bitiş çapını tespit et
        let smartDiameter = 10; // Varsayılan değer
        
        if (this.bodyComponents.length > 0) {
            // Bir önceki bileşen var, onun bitiş çapını al
            const previousComponent = this.bodyComponents[0];
            if (previousComponent.type === 'bodyTube') {
                smartDiameter = previousComponent.diameter;
            } else if (previousComponent.type === 'transition') {
                smartDiameter = previousComponent.toDiameter;
            }
        } else {
            // İlk gövde parçası ekleniyor, nose cone'un çapını baz al
            smartDiameter = this.noseCone.diameter;
        }
        
        // Gövde tüpü için sabit numara atama
        const existingBodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube' && comp.componentNumber);
        const maxNumber = existingBodyTubes.length > 0 ? Math.max(...existingBodyTubes.map(comp => comp.componentNumber)) : 0;
        const nextBodyTubeNumber = maxNumber + 1;
        
        const newComponent = {
            type: 'bodyTube',
            id: Date.now(),
            length: 30,
            diameter: smartDiameter,
            wallThickness: 2,
            material: 'plastic',
            finish: 'smooth',
            x: 0,
            y: 0,
            componentNumber: nextBodyTubeNumber, // Sabit numara
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getBodyComponentDefaultColor(newComponent as BodyComponent);
        
        this.bodyComponents.unshift(newComponent);

        this.finsList.forEach(fin => {
            if (fin.parentBodyId === null || fin.parentBodyId === undefined) {
                fin.parentBodyId = newComponent.id;
            }
        });

        this.syncComponentsArray();
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateAllBodyComponents();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('bodyComponentsModal');
        this.isNewlyAddedBodyComponent = true;
        this.openBodyTubeParameterModal(newComponent.id);
    }
    private addTransition(): void {
        // Geçiş için sabit numara atama
        const existingTransitions = this.bodyComponents.filter(comp => comp.type === 'transition' && comp.componentNumber);
        const maxNumber = existingTransitions.length > 0 ? Math.max(...existingTransitions.map(comp => comp.componentNumber)) : 0;
        const nextTransitionNumber = maxNumber + 1;
        
        const newComponent = {
            type: 'transition',
            id: Date.now(),
            length: 5,
            fromDiameter: 8, // Varsayılan Başlangıç Çapı
            toDiameter: 10, // Varsayılan Bitiş Çapı
            wallThickness: 2,
            material: 'plastic',
            finish: 'smooth',
            x: 0,
            y: 0,
            componentNumber: nextTransitionNumber, // Sabit numara
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getBodyComponentDefaultColor(newComponent as BodyComponent);
        
        this.bodyComponents.unshift(newComponent);

        this.finsList.forEach(fin => {
            if (fin.parentBodyId === null || fin.parentBodyId === undefined) {
                fin.parentBodyId = newComponent.id;
            }
        });

        this.syncComponentsArray();
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateAllBodyComponents();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('bodyComponentsModal');
        this.isNewlyAddedBodyComponent = true;
        this.openTransitionParameterModal(newComponent.id);
    }

    private removeBodyComponent(componentId: string): void {
        // Önce bu gövde tüpüne bağlı iç bileşenleri temizle
        this.internalComponents = this.internalComponents.filter(component => component.parentId != componentId);
        
        // Gövde tüpünü sil
        this.bodyComponents = this.bodyComponents.filter(component => component.id != componentId);

        // Eğer silinen gövde finlerin ebeveyni ise, yeni bir ebeveyn ata
        if (this.finsList.length > 0) {
            const fallbackBody = this.bodyComponents.length > 0 ? this.bodyComponents[0] : null;
            this.finsList.forEach(fin => {
                if (fin.parentBodyId != null && fin.parentBodyId == componentId) {
                    fin.parentBodyId = fallbackBody ? fallbackBody.id : null;
                }
            });
        }

        this.syncComponentsArray();
        this.renderBodyComponents();
        this.renderInternalComponents(); // İç bileşenleri yeniden render et
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }
    // Bileşen uzunluğunu hesaplayan yardımcı fonksiyon
    private getComponentLength(component: any): number {
        switch (component.type) {
            case 'innerTube':
                return component.length; // cm
            case 'bulkhead':
                return component.thickness / 10; // mm'den cm'ye çevir
            case 'engineBlock':
                return component.thickness / 10; // mm'den cm'ye çevir
            case 'parachute':
                return component.packedLength; // cm
            case 'massComponent':
                return component.length; // cm
            case 'avionicsPart':
                return component.height || 0; // cm
            case 'shockCord':
                return (component.length || 0) + (2 * this.getShockCordTriangleMetrics().widthCm); // cm
            default:
                return component.length || 0;
        }
    }

    private ensureParachuteExtendedFields(component: any): void {
        if (component.type !== 'parachute') {
            return;
        }
        if (component.canopyDiameterCm == null || Number.isNaN(Number(component.canopyDiameterCm))) {
            component.canopyDiameterCm = 40;
        }
        if (!component.canopyMaterial) {
            component.canopyMaterial = 'ripstopNylon';
        }
        if (component.canopyDragCoefficient == null || Number.isNaN(Number(component.canopyDragCoefficient))) {
            component.canopyDragCoefficient = 0.8;
        }
        if (component.shroudLineCount == null || Number.isNaN(Number(component.shroudLineCount))) {
            component.shroudLineCount = 6;
        }
        if (component.shroudLineLengthCm == null || Number.isNaN(Number(component.shroudLineLengthCm))) {
            component.shroudLineLengthCm = 50;
        }
        if (!component.shroudLineMaterial) {
            component.shroudLineMaterial = 'braidedNylon';
        }
    }

    /** Kanopi kumaşı: açılmış çap ve malzemeye göre tahmini kütle (g). Çizimi etkilemez. */
    private getParachuteCanopyFabricMassGrams(component: any): number {
        this.ensureParachuteExtendedFields(component);
        const dCm = Math.max(Number(component.canopyDiameterCm) || 0.1, 0.1);
        const dM = dCm / 100;
        const areaM2 = Math.PI * (dM / 2) * (dM / 2);
        const mat = String(component.canopyMaterial || 'ripstopNylon');
        const gPerM2: Record<string, number> = {
            cellophane: 32,
            mylar: 48,
            ripstopNylon: 55,
            silk: 40,
            paper: 75
        };
        return areaM2 * (gPerM2[mat] ?? 55);
    }

    /** Taşıyıcı ipler: adet, uzunluk ve malzemeye göre tahmini kütle (g). Çizimi etkilemez. */
    private getParachuteShroudLinesMassGrams(component: any): number {
        this.ensureParachuteExtendedFields(component);
        const n = Math.max(0, Math.floor(Number(component.shroudLineCount) || 0));
        const lenCm = Math.max(Number(component.shroudLineLengthCm) || 0, 0);
        const lenM = lenCm / 100;
        const mat = String(component.shroudLineMaterial || 'braidedNylon');
        const gPerM: Record<string, number> = {
            braidedNylon: 2.4,
            elasticCord: 1.1,
            elasticRubberBand: 0.65,
            kevlar12Strand: 3.4,
            kevlar138: 0.045,
            kevlar207: 0.068,
            kevlar346: 0.105,
            kevlar415: 0.128
        };
        return n * lenM * (gPerM[mat] ?? 2.4);
    }

    /** Boyutlar sekmesindeki kütle + kanopi + taşıyıcı ipler (g). */
    private getParachuteTotalMassGrams(component: any): number {
        if (component.type !== 'parachute') {
            return Number(component.mass) || 0;
        }
        this.ensureParachuteExtendedFields(component);
        const base = Math.max(0, Number(component.mass) || 0);
        return base + this.getParachuteCanopyFabricMassGrams(component) + this.getParachuteShroudLinesMassGrams(component);
    }

    // Otomatik konumlandırma için yardımcı fonksiyon (burun konisinden başlayarak)
    private calculateAutoPosition(parentId: number): number {
        // 1. Ebeveyn gövde tüpünü bul
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === parentId);
        if (!parentBodyTube) {
            return 0;
        }
        
        // 2. Sadece bu ebeveyne ait olan iç bileşenleri bul
        const siblingComponents = this.internalComponents.filter(comp => comp.parentId === parentId);
        
        if (siblingComponents.length === 0) {
            // Eğer ebeveyn gövde boşsa, en başa (burun konisi tarafına) yerleştir.
            // Konum 0, "üstten 0cm içeride" demektir.
            return 0;
        }
        
        // 3. Mevcut bileşenleri konumlarına göre sırala (en büyükten en küçüğe).
        // Bu, burun konisine en uzak (motora en yakın) olanı en başa getirir.
        siblingComponents.sort((a, b) => b.positionFromTop - a.positionFromTop);
        
        // 4. En uzaktaki bileşeni bul ve yenisini onun hemen arkasına ekle.
        const furthestComponent = siblingComponents[0];
        const furthestComponentLength = this.getComponentLength(furthestComponent);
        
        // Yeni bileşenin başlangıç konumu = en uzaktakinin başlangıcı + en uzaktakinin uzunluğu
        return furthestComponent.positionFromTop + furthestComponentLength;
    }


    addInnerTube(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'innerTube',
            id: Date.now(),
            parentId: parentBodyTube.id,
            length: 10,
            outerDiameter: 5,
            wallThickness: 1.5,
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            material: 'cardboard',
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openInnerTubeParameterModal(newComponent.id);
    }

    addBulkhead(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        // Default values: 3 mm thickness, parent body tube diameter, 0 inner diameter
        // Store thickness in mm (internal storage format)
        // Default 3 mm should be stored as 3 mm regardless of current unit system
        const thicknessInMm = 3; // 3 mm default thickness

        const newComponent = {
            type: 'bulkhead',
            id: Date.now(),
            parentId: parentBodyTube.id,
            thickness: thicknessInMm,
            outerDiameter: parentBodyTube.diameter,
            innerDiameter: 0,
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            material: 'plywood',
            screwHoles: 4,
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openBulkheadParameterModal(newComponent.id);
    }

    addEngineBlock(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'engineBlock',
            id: Date.now(),
            parentId: parentBodyTube.id,
            thickness: 5,
            outerDiameter: parentBodyTube.diameter,
            innerDiameter: 0,
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            material: 'plywood',
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openEngineBlockParameterModal(newComponent.id);
    }

    addParachute(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'parachute',
            id: Date.now(),
            parentId: parentBodyTube.id,
            packedDiameter: 8,
            packedLength: 12,
            mass: 50,
            canopyDiameterCm: 40,
            canopyMaterial: 'ripstopNylon',
            canopyDragCoefficient: 0.8,
            shroudLineCount: 6,
            shroudLineLengthCm: 50,
            shroudLineMaterial: 'braidedNylon',
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openParachuteParameterModal(newComponent.id);
    }

    addShockCord(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'shockCord',
            id: Date.now(),
            parentId: parentBodyTube.id,
            length: 7,
            verticalOffset: 0,
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openShockCordParameterModal(newComponent.id);
    }

    addMassComponent(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'massComponent',
            id: Date.now(),
            parentId: parentBodyTube.id,
            diameter: 4,
            length: 2,
            mass: 75,
            positionFromTop: autoPosition, // Otomatik hesaplanan konum
            positionOffset: 0, // Yeni offset özelliği
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openMassComponentParameterModal(newComponent.id);
    }

    addAvionicsPart(): void {
        const parentBodyTube = this.getDefaultBodyTube();
        if (!parentBodyTube) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        const autoPosition = this.calculateAutoPosition(parentBodyTube.id);

        const newComponent = {
            type: 'avionicsPart',
            id: Date.now(),
            parentId: parentBodyTube.id,
            name: 'Aviyonik Parça',
            width: 5,
            height: 5,
            shape: 'rectangle',
            positionFromTop: autoPosition,
            positionOffset: 0,
            useDefaultColor: true,
            customColor: undefined,
            notes: ''
        };
        newComponent.customColor = this.getInternalComponentDefaultColor(newComponent);

        this.internalComponents.push(newComponent);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal for the new component
        this.closeModal('internalComponentsModal');
        this.isNewlyAddedInternalComponent = true;
        this.openAvionicsPartParameterModal(newComponent.id);
    }

    private removeInternalComponent(componentId: string): void {
        console.log('Removing internal component:', componentId);
        console.log('Component ID type:', typeof componentId);
        console.log('Before removal, components count:', this.internalComponents.length);
        console.log('Available component IDs:', this.internalComponents.map(c => ({ id: c.id, type: typeof c.id })));
        
        // Convert componentId to number for comparison
        const numericComponentId = parseInt(componentId);
        console.log('Numeric component ID:', numericComponentId);
        
        this.internalComponents = this.internalComponents.filter(component => {
            const componentIdNum = parseInt(component.id);
            const shouldKeep = componentIdNum !== numericComponentId;
            console.log(`Component ${component.id} (${componentIdNum}) vs ${numericComponentId}: ${shouldKeep ? 'keep' : 'remove'}`);
            return shouldKeep;
        });
        
        console.log('After removal, components count:', this.internalComponents.length);
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    private restorePendingInternalFieldFocus(): void {
        if (!this.pendingInternalFieldFocus) {
            return;
        }

        const { componentId, property, caret } = this.pendingInternalFieldFocus;

        setTimeout(() => {
            const selector = `[data-component-id="${componentId}"] [name="${property}"]`;
            const element = document.querySelector(selector) as HTMLInputElement | null;
            if (element) {
                element.focus();
                if (element.type === 'number' && caret !== null && typeof element.setSelectionRange === 'function') {
                    const pos = Math.min(caret, element.value.length);
                    element.setSelectionRange(pos, pos);
                }
            }
        }, 0);

        this.pendingInternalFieldFocus = null;
    }

    private updateInternalComponent(componentId: string, property: string, value: any): void {
        const component = this.internalComponents.find(comp => comp.id == componentId);
        if (component) {
            if (property === 'customColor') {
                const sanitized = this.sanitizeHexColor(value);
                if (sanitized) {
                    component.customColor = sanitized;
                    component.useDefaultColor = false;
                }
                this.draw();
                return;
            }
            if (property === 'useDefaultColor') {
                component.useDefaultColor = !!value;
                this.draw();
                return;
            }
            if (property === 'parentId') {
                const parsed = parseInt(value, 10);
                if (isNaN(parsed)) {
                    return;
                }
                const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === parsed);
                if (!parentBodyTube) {
                    return;
                }

                const oldParentId = component.parentId;
                if (oldParentId === parentBodyTube.id) {
                    return;
                }

                const oldParent = this.bodyComponents.find(bodyComp => bodyComp.id === oldParentId);
                const oldOffset = component.positionOffset || 0;
                const componentLength = this.getComponentLength(component);
                let oldTailGap = 0;
                if (oldParent) {
                    oldTailGap = oldParent.length - (component.positionFromTop + oldOffset + componentLength);
                    if (!isFinite(oldTailGap) || oldTailGap < 0) {
                        oldTailGap = 0;
                    }
                }

                const maxPosition = Math.max(parentBodyTube.length - componentLength, 0);
                let newPositionFromTop = parentBodyTube.length - componentLength - oldTailGap;
                if (!isFinite(newPositionFromTop) || newPositionFromTop < 0) {
                    newPositionFromTop = 0;
                } else if (newPositionFromTop > maxPosition) {
                    newPositionFromTop = maxPosition;
                }

                const minOffset = -newPositionFromTop;
                // Allow offset to move component all the way to nose cone tip, but not beyond
                // Calculate where the parent body tube is in the rocket structure
                let parentBodyTubeIndex = this.bodyComponents.findIndex(b => b.id === parentBodyTube.id);
                let bodyComponentsBeforeParent = 0;
                for (let i = 0; i < parentBodyTubeIndex; i++) {
                    bodyComponentsBeforeParent += this.bodyComponents[i].length;
                }
                // Component's right edge (without offset) position from nose cone start:
                // Parent right end is at: -(bodyComponentsBeforeParent + parentBodyTube.length) from nose cone start
                // Component right edge is at: -(bodyComponentsBeforeParent + parentBodyTube.length - newPositionFromTop) from nose cone start
                // Nose cone tip is at: +this.noseCone.length from nose cone start
                // Distance from component right edge to nose cone tip:
                const distanceToNoseConeTip = this.noseCone.length + bodyComponentsBeforeParent + parentBodyTube.length - newPositionFromTop;
                // Since offset multiplier is 0.5 in drawing, we need offset = 2 * distance to move that far
                const maxOffsetAllowed = distanceToNoseConeTip * 2;
                let adjustedOffset = oldOffset;
                if (adjustedOffset < minOffset) {
                    adjustedOffset = minOffset;
                } else if (adjustedOffset > maxOffsetAllowed) {
                    adjustedOffset = maxOffsetAllowed;
                }

                component.parentId = parentBodyTube.id;
                component.positionFromTop = newPositionFromTop;
                component.positionOffset = adjustedOffset;

                this.renderInternalComponents();
                this.renderComponentList();
                this.updateTotalRocketProperties();
                this.updateComponentTree();
                this.draw();
                return;
            }

            if (property === 'length' || property === 'outerDiameter' || property === 'wallThickness' || 
                property === 'thickness' || property === 'packedDiameter' || property === 'packedLength' || 
                property === 'mass' || property === 'diameter' || property === 'positionFromTop' || 
                property === 'screwHoles' || property === 'positionOffset' || property === 'verticalOffset' || property === 'width' || property === 'height') {
                // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
                // positionOffset ve verticalOffset için 0 geçerli bir değer olabilir
                const canBeZero = property === 'positionOffset' || property === 'verticalOffset' || property === 'screwHoles';
                if (!value || value.toString().trim() === '' || value === '-' || value === '.' || value === ',') {
                    return;
                }
                let numericValue = parseFloat(value.toString());
                // Geçerli bir sayı değilse kontrol yapma
                if (isNaN(numericValue)) {
                    return;
                }
                // 0 değeri kontrolü (bazı property'ler için 0 geçerli)
                if (!canBeZero && numericValue <= 0) {
                    return;
                }
                if (canBeZero && numericValue < 0) {
                    return;
                }
                
                // Değer doğrulama
                if (property === 'positionFromTop') {
                    // Ebeveyn gövdenin uzunluğunu kontrol et
                    const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
                    if (parentBodyTube && numericValue > parentBodyTube.length) {
                        numericValue = parentBodyTube.length;
                        this.showAlert(`Konum değeri ebeveyn gövdenin uzunluğundan (${parentBodyTube.length}cm) büyük olamaz. Değer ${parentBodyTube.length}cm olarak ayarlandı.`, 'warning');
                    }
                }
                
                if (property === 'positionOffset') {
                    // Offset değeri için sınırlama kaldırıldı - sınırsız hareket
                    // Çakışma kontrolü
                    this.checkPositionCollision(component, numericValue);
                }

                if (property === 'verticalOffset') {
                    const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
                    if (parentBodyTube) {
                        const triangleMetrics = this.getShockCordTriangleMetrics();
                        const maxVertical = Math.max((parentBodyTube.diameter / 2) - (triangleMetrics.heightPx / this.scale / 2), 0);
                        if (numericValue < -maxVertical) {
                            numericValue = -maxVertical;
                        } else if (numericValue > maxVertical) {
                            numericValue = maxVertical;
                        }
                    }
                }

                if ((property === 'width' || property === 'height') && numericValue < 0.1) {
                    numericValue = 0.1;
                }
                
                if (property === 'outerDiameter' && component.type === 'innerTube') {
                    // İç tüpün çapının ebeveyn gövdenin çapından küçük olmasını sağla
                    const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
                    if (parentBodyTube && numericValue >= parentBodyTube.diameter) {
                        numericValue = parentBodyTube.diameter - 0.1; // 0.1cm boşluk bırak
                        this.showAlert(`İç tüpün çapı ebeveyn gövdenin çapından (${parentBodyTube.diameter}cm) küçük olmalıdır. Değer ${numericValue}cm olarak ayarlandı.`, 'warning');
                    }
                }
                
                component[property] = numericValue;
                
                // Eğer uzunluk değiştiyse, aynı ebeveyn gövdedeki diğer bileşenlerin konumlarını yeniden hesapla
                if (property === 'length' && component.type !== 'shockCord') {
                    this.recalculatePositionsAfterLengthChange(component);
                }
            } else {
                component[property] = value;
            }

            if (component.type === 'avionicsPart') {
                if (property === 'name') {
                    this.updateAvionicsHeader(component);
                    this.updateComponentTree();
                }
                this.updateAvionicsPreview(component);
            }
            this.updateTotalRocketProperties();
            this.renderComponentList(); // Bileşen Sırası bölümünü güncelle
            this.draw();
        }

        this.restorePendingInternalFieldFocus();
    }

    // Uzunluk değişikliği sonrası konumları yeniden hesapla (basit toplam uzunluk mantığı)
    private recalculatePositionsAfterLengthChange(changedComponent: any): void {
        // Aynı ebeveyn gövdedeki tüm bileşenleri bul
        const siblings = this.internalComponents.filter(comp => 
            comp.parentId === changedComponent.parentId
        );
        
        // Bileşenleri final position'a göre sırala (ekleme sırasını korumak için)
        siblings.sort((a, b) => {
            const aFinal = a.positionFromTop + (a.positionOffset || 0);
            const bFinal = b.positionFromTop + (b.positionOffset || 0);
            return aFinal - bFinal;
        });
        
        // Basit toplam uzunluk mantığı ile yeniden konumlandır
        let currentPosition = 0;
        siblings.forEach(component => {
            component.positionFromTop = currentPosition;
            currentPosition += this.getComponentLength(component);
        });
        
        // Arayüzü güncelle
        this.renderInternalComponents();
    }

    // Mevcut iç bileşenlerin konumlarını düzelt (basit toplam uzunluk mantığı)
    fixExistingInternalComponentPositions(): void {
        // Tüm ebeveyn gövde ID'lerini bul
        const parentIds = [...new Set(this.internalComponents.map(comp => comp.parentId))];
        
        parentIds.forEach(parentId => {
            // Bu ebeveyn gövdeye ait bileşenleri bul
            const siblings = this.internalComponents.filter(comp => comp.parentId === parentId);
            
            if (siblings.length === 0) return;
            
            // Bileşenleri mevcut final position'a göre sırala (ekleme sırasını korumak için)
            siblings.sort((a, b) => {
                const aFinal = a.positionFromTop + (a.positionOffset || 0);
                const bFinal = b.positionFromTop + (b.positionOffset || 0);
                return aFinal - bFinal;
            });
            
            // Basit toplam uzunluk mantığı ile yeniden konumlandır
            let currentPosition = 0;
            siblings.forEach(component => {
                component.positionFromTop = currentPosition;
                component.positionOffset = component.positionOffset || 0;
                currentPosition += this.getComponentLength(component);
            });
        });
        
        // Arayüzü güncelle
        this.renderInternalComponents();
        this.draw();
    }

    // Çakışma kontrolü fonksiyonu - sınırlama kaldırıldı
    private checkPositionCollision(component: any, offsetValue: number): boolean {
        // Sınırsız hareket için çakışma kontrolü kaldırıldı
        // Artık bileşenler istediği yere konumlandırılabilir
        return;
    }
    private renderInternalComponents(): void {
        // Eski container kaldırıldı - tüm parametreler artık modallar üzerinden yönetiliyor
    }

    private updateBodyComponent(componentId: string, property: string, value: any): void {
        const component = this.bodyComponents.find(comp => comp.id == componentId);
        if (component) {
            if (property === 'customColor') {
                const sanitized = this.sanitizeHexColor(value);
                if (sanitized) {
                    component.customColor = sanitized;
                    component.useDefaultColor = false;
                }
                this.draw();
                return;
            }
            if (property === 'useDefaultColor') {
                component.useDefaultColor = !!value;
                this.draw();
                return;
            }
            if (property === 'length' || property === 'diameter' || property === 'fromDiameter' || property === 'toDiameter' || property === 'wallThickness') {
                // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
                if (!value || value.toString().trim() === '' || value === '-' || value === '.' || value === ',') {
                    return;
                }
                const numericValue = parseFloat(value.toString());
                // Geçerli bir sayı değilse kontrol yapma
                if (isNaN(numericValue) || numericValue <= 0) {
                    return;
                }
                component[property] = numericValue;
            } else {
                component[property] = value;
            }
            
            if (property === 'material' && (component.useDefaultColor === undefined || component.useDefaultColor)) {
                const wrapper = document.querySelector(`[data-component-id="${component.id}"] .color-control`);
                if (wrapper) {
                    const defaultColor = this.getBodyComponentDefaultColor(component as BodyComponent);
                    this.updateColorInputsState(wrapper, defaultColor, true);
                }
            }
            
            this.updateRocketInfo();
            this.updateBodyComponentProperties(component);
            this.renderComponentList(); // Bileşen Sırası bölümünü güncelle
            this.refreshFinParentSelection();
            this.draw();
        }
    }

    private renderBodyComponents(): void {
        // Eski container kaldırıldı - tüm parametreler artık modallar üzerinden yönetiliyor
        // Fins parent seçeneklerini güncelle
        this.refreshFinParentSelection();
        // Engine parent seçeneklerini güncelle
        this.refreshEngineParentSelection();
    }

    private refreshFinParentSelection(): void {
        if (!this.fins) {
            return;
        }

        const select = document.getElementById('finParentBodySelect') as HTMLSelectElement | null;
        if (!select) {
            return;
        }

        const { html, selectedId } = this.buildBodySelectionOptions(this.fins.parentBodyId, true);
        select.innerHTML = html;

        if (selectedId !== null) {
            this.fins.parentBodyId = selectedId;
            select.value = selectedId.toString();
            select.disabled = false;
        } else {
            this.fins.parentBodyId = null;
            select.disabled = true;
        }
    }

    private refreshEngineParentSelection(): void {
        if (!this.engine) {
            return;
        }

        const select = document.getElementById('engineParentBodySelect') as HTMLSelectElement | null;
        if (!select) {
            return;
        }

        const { html, selectedId } = this.buildBodySelectionOptions(this.engine.parentBodyId, false);
        select.innerHTML = html;

        if (selectedId !== null) {
            this.engine.parentBodyId = selectedId;
            select.value = selectedId.toString();
            select.disabled = false;
        } else {
            this.engine.parentBodyId = null;
            select.disabled = true;
        }
    }

    private buildBodySelectionOptions(selectedId: number | null, includeTransitions: boolean = false): { html: string; selectedId: number | null } {
        const relevantComponents = this.bodyComponents.filter(component =>
            component.type === 'bodyTube' || (includeTransitions && component.type === 'transition')
        );

        if (relevantComponents.length === 0) {
            return {
                html: '<option value="">Gövde bulunamadı</option>',
                selectedId: null
            };
        }

        const allBodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
        const allTransitions = this.bodyComponents.filter(comp => comp.type === 'transition');

        let resolvedSelectedId = selectedId;
        const isValidSelection = resolvedSelectedId != null && relevantComponents.some(comp => comp.id === resolvedSelectedId);

        if (!isValidSelection) {
            if (!includeTransitions) {
                const defaultBody = this.getDefaultBodyTube();
                resolvedSelectedId = defaultBody ? defaultBody.id : null;
            } else {
                resolvedSelectedId = relevantComponents[0]?.id ?? null;
            }
        }

        const html = relevantComponents.map(component => {
            let label: string;
            if (component.type === 'bodyTube') {
                const index = allBodyTubes.findIndex(tube => tube.id === component.id);
                const number = allBodyTubes.length - index;
                label = `Gövde Tüpü #${number} • ${component.length}cm • Ø${component.diameter}cm`;
            } else {
                const index = allTransitions.findIndex(transition => transition.id === component.id);
                const number = allTransitions.length - index;
                label = `Geçiş #${number} • ${component.length}cm • Ø${component.fromDiameter}→${component.toDiameter}cm`;
            }

            return `
                <option value="${component.id}" ${component.id === resolvedSelectedId ? 'selected' : ''}>
                    ${label}
                </option>
            `;
        }).join('');

        return { html, selectedId: resolvedSelectedId };
    }

    private getDefaultBodyTube(): BodyComponent | null {
        const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
        if (bodyTubes.length === 0) {
            return null;
        }
        return bodyTubes[bodyTubes.length - 1];
    }

    private getBodyComponentStartDistance(bodyId: number | null | undefined): number {
        if (bodyId == null) {
            return 0;
        }

        let distance = 0;
        for (let i = 0; i < this.bodyComponents.length; i++) {
            const component = this.bodyComponents[i];
            if (component.id === bodyId) {
                break;
            }
            distance += component.length;
        }
        return distance;
    }

    private renderComponentList(): void {
        // Component order functionality removed
    }

    // Safe method to update component list without causing change detection issues
    private safeRenderComponentList(): void {
        // Component order functionality removed
    }
    private applyDynamicStyles(): void {
        // Eski containerlar kaldırıldı - tüm parametreler artık modallar üzerinden yönetiliyor
    }


    private createComponentElement(component: any, index: number): string {
        const div = document.createElement('div');
        div.className = 'component-section';
        div.setAttribute('data-component-id', component.id);
        div.setAttribute('draggable', 'true');
        
        const componentType = component.type === 'bodyTube' ? 'Gövde Tüpü' : 'Geçiş';
        
        // Gövde ve geçişlerin kendi aralarında numaralandırılması
        let componentNumber: number;
        if (component.type === 'bodyTube') {
            // Sadece gövde tüplerini say
            const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
            const currentBodyTubeIndex = bodyTubes.findIndex(comp => comp.id === component.id);
            componentNumber = bodyTubes.length - currentBodyTubeIndex;
        } else {
            // Sadece geçişleri say
            const transitions = this.bodyComponents.filter(comp => comp.type === 'transition');
            const currentTransitionIndex = transitions.findIndex(comp => comp.id === component.id);
            componentNumber = transitions.length - currentTransitionIndex;
        }
        
        const componentLabel = `${componentType} #${componentNumber}`;
        
        div.innerHTML = `
            <div class="component-header">
                <h4>${componentLabel}</h4>
                <button class="remove-component btn btn-secondary" data-component-id="${component.id}">Kaldır</button>
            </div>
            <div class="component-controls">
                ${this.createComponentControls(component, componentLabel)}
            </div>
        `;
        
        return div;
    }
    private createComponentControls(component: any, componentLabel?: string): string {
        const notesPlaceholder = componentLabel ? `${componentLabel} için notlar ekleyin` : undefined;
        const notesLabel = componentLabel ? `${componentLabel} notları` : undefined;

        if (component.type === 'bodyTube') {
            const resolvedColor = this.resolveComponentColor(
                component.useDefaultColor,
                component.customColor,
                this.getBodyComponentDefaultColor(component)
            );
            return `
                <div class="control-subsection">
                    <h4>Boyutlar</h4>
                    <div class="control-group">
                        <label>Uzunluk (cm):</label>
                        <input type="number" name="length" data-component-id="${component.id}" value="${component.length}" min="0.01" step="0.01">
                    </div>
                    <div class="control-group">
                        <label>Çap (cm):</label>
                        <input type="number" name="diameter" data-component-id="${component.id}" value="${component.diameter}" min="0.01" step="0.01">
                    </div>
                    <div class="control-group">
                        <label>Duvar Kalınlığı (mm):</label>
                        <input type="number" name="wallThickness" data-component-id="${component.id}" value="${component.wallThickness}" min="0.001" step="0.001">
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Malzeme ve Yüzey</h4>
                    <div class="control-group">
                        <label>Malzeme:</label>
                        <select name="material" data-component-id="${component.id}">
                            <option value="plastic" ${component.material === 'plastic' ? 'selected' : ''}>Plastik (ABS)</option>
                            <option value="aluminum" ${component.material === 'aluminum' ? 'selected' : ''}>Alüminyum</option>
                            <option value="carbon" ${component.material === 'carbon' ? 'selected' : ''}>Karbon Fiber</option>
                            <option value="fiberglass" ${component.material === 'fiberglass' ? 'selected' : ''}>Fiberglass</option>
                            <option value="foam" ${component.material === 'foam' ? 'selected' : ''}>Köpük</option>
                            <option value="custom">Kendi Malzemeni Ekle...</option>
                        </select>
                    </div>
                    <div class="control-group">
                        <label>Yüzey İşlemi:</label>
                        <select name="finish" data-component-id="${component.id}">
                            <option value="smooth" ${component.finish === 'smooth' ? 'selected' : ''}>Pürüzsüz</option>
                            <option value="sanded" ${component.finish === 'sanded' ? 'selected' : ''}>Zımparalı</option>
                            <option value="rough" ${component.finish === 'rough' ? 'selected' : ''}>Pürüzlü/Boyasız</option>
                        </select>
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Özellikler</h4>
                    <div class="property-display">
                        <div class="property-item">
                            <span class="property-label">Ağırlık:</span>
                            <span class="component-weight">0 g</span>
                        </div>
                        <div class="property-item">
                            <span class="property-label">Hacim:</span>
                            <span class="component-volume">0 cm³</span>
                        </div>
                        <div class="property-item">
                            <span class="property-label">Yoğunluk:</span>
                            <span class="component-density">0 g/cm³</span>
                        </div>
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Görselleştirme</h4>
                    <div class="control-group">
                        <label>Renk:</label>
                        ${this.buildColorControlMarkup(component.id, resolvedColor, component.useDefaultColor !== false)}
                    </div>
                </div>
                ${this.buildComponentNotesSection(component.id, component.notes, notesPlaceholder, notesLabel)}
            `;
        } else if (component.type === 'transition') {
            const resolvedColor = this.resolveComponentColor(
                component.useDefaultColor,
                component.customColor,
                this.getBodyComponentDefaultColor(component)
            );
            return `
                <div class="control-subsection">
                    <h4>Boyutlar</h4>
                    <div class="control-group">
                        <label>Uzunluk (cm):</label>
                        <input type="number" name="length" data-component-id="${component.id}" value="${component.length}" min="0.01" step="0.01">
                    </div>
                    <div class="control-group">
                        <label>Başlangıç Çapı (cm):</label>
                        <input type="number" name="fromDiameter" data-component-id="${component.id}" value="${component.fromDiameter}" min="0.01" step="0.01">
                    </div>
                    <div class="control-group">
                        <label>Bitiş Çapı (cm):</label>
                        <input type="number" name="toDiameter" data-component-id="${component.id}" value="${component.toDiameter}" min="0.01" step="0.01">
                    </div>
                    <div class="control-group">
                        <label>Duvar Kalınlığı (mm):</label>
                        <input type="number" name="wallThickness" data-component-id="${component.id}" value="${component.wallThickness}" min="0.001" step="0.001">
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Malzeme ve Yüzey</h4>
                    <div class="control-group">
                        <label>Malzeme:</label>
                        <select name="material" data-component-id="${component.id}">
                            <option value="plastic" ${component.material === 'plastic' ? 'selected' : ''}>Plastik (ABS)</option>
                            <option value="aluminum" ${component.material === 'aluminum' ? 'selected' : ''}>Alüminyum</option>
                            <option value="carbon" ${component.material === 'carbon' ? 'selected' : ''}>Karbon Fiber</option>
                            <option value="fiberglass" ${component.material === 'fiberglass' ? 'selected' : ''}>Fiberglass</option>
                            <option value="foam" ${component.material === 'foam' ? 'selected' : ''}>Köpük</option>
                            <option value="custom">Kendi Malzemeni Ekle...</option>
                        </select>
                    </div>
                    <div class="control-group">
                        <label>Yüzey İşlemi:</label>
                        <select name="finish" data-component-id="${component.id}">
                            <option value="smooth" ${component.finish === 'smooth' ? 'selected' : ''}>Pürüzsüz</option>
                            <option value="sanded" ${component.finish === 'sanded' ? 'selected' : ''}>Zımparalı</option>
                            <option value="rough" ${component.finish === 'rough' ? 'selected' : ''}>Pürüzlü/Boyasız</option>
                        </select>
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Özellikler</h4>
                    <div class="property-display">
                        <div class="property-item">
                            <span class="property-label">Ağırlık:</span>
                            <span class="component-weight">0 g</span>
                        </div>
                        <div class="property-item">
                            <span class="property-label">Hacim:</span>
                            <span class="component-volume">0 cm³</span>
                        </div>
                        <div class="property-item">
                            <span class="property-label">Yoğunluk:</span>
                            <span class="component-density">0 g/cm³</span>
                        </div>
                    </div>
                </div>
                <div class="control-subsection">
                    <h4>Görselleştirme</h4>
                    <div class="control-group">
                        <label>Renk:</label>
                        ${this.buildColorControlMarkup(component.id, resolvedColor, component.useDefaultColor !== false)}
                    </div>
                </div>
                ${this.buildComponentNotesSection(component.id, component.notes, notesPlaceholder, notesLabel)}
            `;
        }
    }

    private buildComponentNotesSection(
        componentId: number | string,
        notesValue: string | undefined,
        placeholder: string = 'Bu bileşen için notlar ekleyin',
        labelText: string = 'Bu bileşen için notlar:'
    ): string {
        const safeNotes = this.escapeHtml(notesValue || '');
        const safePlaceholder = this.escapeHtml(placeholder);
        const safeLabel = this.escapeHtml(labelText);
        return `
            <div class="control-subsection notes-section">
                <h4>Notlar</h4>
                <div class="control-group">
                    <label>${safeLabel}</label>
                    <textarea class="notes-textarea" name="notes" data-component-id="${componentId}" rows="3" placeholder="${safePlaceholder}">${safeNotes}</textarea>
                </div>
            </div>
        `;
    }

    private buildColorControlMarkup(
        componentId: number | string,
        resolvedColor: string,
        useDefaultColor: boolean
    ): string {
        const disabledAttr = useDefaultColor ? 'disabled' : '';
        const normalizedColor = this.sanitizeHexColor(resolvedColor) || '#FFFFFF';
        return `
            <div class="color-control" data-component-id="${componentId}">
                <label class="color-default-option">
                    <input type="checkbox" class="component-color-default" name="useDefaultColor" data-component-id="${componentId}" ${useDefaultColor ? 'checked' : ''}>
                    Use Default
                </label>
                <div class="color-input-wrapper">
                    <input type="text" class="color-hex-input" name="customColor" data-component-id="${componentId}" value="${normalizedColor}" ${disabledAttr} maxlength="7" placeholder="#FFFFFF">
                    <input type="color" class="color-picker-input" data-component-id="${componentId}" value="${normalizedColor}" ${disabledAttr}>
                </div>
                <small class="color-help-text">Hex kodu girin veya renk seçiciyi kullanın.</small>
            </div>
        `;
    }
    private draw(): void {
        this.ensureDefaultColors();
        // Bölüm 5: Son Entegrasyon - Doğru çizim sırası
        this.clearCanvas();
        this.drawGrid();      // Önce ızgara
        this.drawRulers();    // Sonra cetvel
        this.drawFins('back');  // 1. Önce arkadaki finleri çiz
        this.drawRocket();    // 2. Sonra roketin gövdesini çiz
        this.drawFins('front'); // 3. En son öndeki finleri çiz
        this.drawCGandCP();   // 4. CG ve CP noktalarını çiz
    }
    
    /** Omuz uzunluğu (cm) — gövde ile burun arası; çizim ve CG ile uyumlu */
    private getShoulderLengthCm(): number {
        return this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;
    }

    /**
     * Gövde bileşeni dizini: 0 = kuyruk (çizimde rocketStartX), son indeks = burun tarafı.
     * Burun ucundan (0) ölçülen istasyon: burun bittiği + omuz sonrası, gövdenin burun tarafı yüzeyi.
     */
    private getBodyForwardEdgeStationFromNoseTipCm(bodyIndex: number): number {
        const Ln = this.noseCone.length;
        const sh = this.getShoulderLengthCm();
        let s = Ln + sh;
        for (let k = bodyIndex + 1; k < this.bodyComponents.length; k++) {
            s += this.bodyComponents[k].length;
        }
        return s;
    }

    private getBodyTailEdgeStationFromNoseTipCm(bodyIndex: number): number {
        return this.getBodyForwardEdgeStationFromNoseTipCm(bodyIndex) + this.bodyComponents[bodyIndex].length;
    }

    /** Kanat setinin ebeveyn gövde indeksi (drawFinSet ile aynı) */
    private getFinParentBodyIndex(fin: Fins): number {
        let finsParent = this.bodyComponents.find(body => body.id === fin.parentBodyId) || null;
        if (!finsParent && this.bodyComponents.length > 0) {
            finsParent = this.bodyComponents[0];
        }
        if (!finsParent) return 0;
        const idx = this.bodyComponents.findIndex(c => c.id === finsParent.id);
        return idx >= 0 ? idx : 0;
    }

    /** Kök ön kenar (buruna bakan) istasyonu, cm — Barrowman x_root_le ile uyumlu */
    private getFinRootLeadingEdgeStationFromNoseTipCm(fin: Fins): number {
        const pi = this.getFinParentBodyIndex(fin);
        const sTrailingRoot =
            this.getBodyTailEdgeStationFromNoseTipCm(pi) - (fin.positionOffset || 0);
        return sTrailingRoot - fin.rootChord;
    }

    /** Yaklaşık kanat kütle CG'si (cm) — kök arka kenardan buruna doğru ~1/3 kök kord */
    private getFinApproxMassCgStationFromNoseTipCm(fin: Fins): number {
        const pi = this.getFinParentBodyIndex(fin);
        const sTrailingRoot =
            this.getBodyTailEdgeStationFromNoseTipCm(pi) - (fin.positionOffset || 0);
        return sTrailingRoot - fin.rootChord / 3;
    }

    /** Motor mount gövde tüpü indeksi (drawRocket ile aynı seçim kuralları). */
    private getEngineParentBodyIndex(): number {
        if (!this.bodyComponents.length) {
            return -1;
        }
        if (this.engine.parentBodyId) {
            const parentBodyTube = this.bodyComponents.find(
                comp => comp.id === this.engine.parentBodyId && comp.type === 'bodyTube'
            );
            if (parentBodyTube) {
                return this.bodyComponents.findIndex(c => c.id === parentBodyTube.id);
            }
        }
        const bodyTubes = this.bodyComponents.filter(c => c.type === 'bodyTube');
        const lastTube = bodyTubes.length > 0 ? bodyTubes[bodyTubes.length - 1] : null;
        return lastTube
            ? this.bodyComponents.findIndex(c => c.id === lastTube.id)
            : this.bodyComponents.length - 1;
    }

    /**
     * Motor ağırlık merkezi — burun ucundan cm.
     * Varsayılan: seçilen tüpün kuyruk kenarından buruna yarı motor uzunluğu.
     * motorCenterOffsetTowardNoseCm: buruna doğru ek kayma; motor tüp içinde kalacak şekilde sınırlanır.
     */
    private getEngineCgFromNoseTipCm(): number {
        const engLenCm = this.engine.length / 10;
        if (!this.bodyComponents.length) {
            return Math.max(0, this.noseCone.length - engLenCm / 2);
        }
        const parentIndex = this.getEngineParentBodyIndex();
        const tail = this.getBodyTailEdgeStationFromNoseTipCm(parentIndex);
        const forward = this.getBodyForwardEdgeStationFromNoseTipCm(parentIndex);
        const offset = this.engine.motorCenterOffsetTowardNoseCm ?? 0;
        const defaultCenter = tail - engLenCm / 2;
        let center = defaultCenter - offset;
        const minC = forward + engLenCm / 2;
        const maxC = tail - engLenCm / 2;
        center = Math.max(minC, Math.min(maxC, center));
        return center;
    }

    // Calculate Center of Gravity (CG) position from nose tip
    private calculateCG(): number {
        let totalMoment = 0; // Weighted sum of positions
        let totalWeight = 0; // Total weight
        
        // Nose cone CG (typically at 2/3 of length from tip for most shapes)
        const noseConeVolume = this.calculateNoseConeVolume();
        const noseConeMaterialProps = this.getMaterialProperties(this.noseCone.material);
        const noseConeWeight = noseConeVolume * noseConeMaterialProps.density;
        let noseConeCG = 0;
        
        // CG position depends on nose cone shape
        if (this.noseCone.shape === 'conical') {
            noseConeCG = this.noseCone.length * (2/3); // Conical: 2/3 from tip
        } else if (this.noseCone.shape === 'ogive') {
            noseConeCG = this.noseCone.length * 0.466; // Ogive: ~46.6% from tip
        } else if (this.noseCone.shape === 'elliptical') {
            noseConeCG = this.noseCone.length * 0.5; // Elliptical: 50% from tip
        } else if (this.noseCone.shape === 'parabolic') {
            noseConeCG = this.noseCone.length * 0.4; // Parabolic: ~40% from tip
        } else {
            noseConeCG = this.noseCone.length * 0.5; // Default: 50%
        }
        
        totalMoment += noseConeWeight * noseConeCG;
        totalWeight += noseConeWeight;
        
        // Body components CG — dizi sırası drawRocket ile aynı: [0]=kuyruk, [son]=burun tarafı
        this.bodyComponents.forEach((component, j) => {
            let componentVolume = 0;
            if (component.type === 'bodyTube') {
                componentVolume = this.calculateBodyTubeVolume(component);
            } else if (component.type === 'transition') {
                componentVolume = this.calculateTransitionVolume(component);
            }
            
            const componentMaterialProps = this.getMaterialProperties(component.material);
            const componentWeight = componentVolume * componentMaterialProps.density;
            const len = component.length;
            const componentCG = this.getBodyForwardEdgeStationFromNoseTipCm(j) + len / 2;
            
            totalMoment += componentWeight * componentCG;
            totalWeight += componentWeight;
        });
        
        // Fins CG — drawFinSet: kök arka kenar = ebeveyn kuyruk kenarı − offset, kütle CG buruna doğru ~kök/3
        if (this.finsList.length > 0) {
            this.finsList.forEach(fin => {
                let finArea = 0;
                if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                    let area = 0;
                    for (let i = 0; i < fin.customPoints.length; i++) {
                        const j = (i + 1) % fin.customPoints.length;
                        area += fin.customPoints[i].x * fin.customPoints[j].y;
                        area -= fin.customPoints[j].x * fin.customPoints[i].y;
                    }
                    finArea = Math.abs(area) / 2;
                } else {
                    finArea = (fin.rootChord + fin.tipChord) / 2 * fin.height;
                }
                
                const finVolumePerFin = finArea * (fin.thickness / 10);
                const materialProps = this.getMaterialProperties(fin.material);
                const singleFinWeight = finVolumePerFin * materialProps.density;
                const totalFinWeight = singleFinWeight * fin.count;
                const finCG = this.getFinApproxMassCgStationFromNoseTipCm(fin);
                
                totalMoment += totalFinWeight * finCG;
                totalWeight += totalFinWeight;
            });
        }
        
        // Engine CG
        const engineWeight = this.engine.totalWeight;
        const enginePosition = this.getEngineCgFromNoseTipCm();
        
        totalMoment += engineWeight * enginePosition;
        totalWeight += engineWeight;
        
        // Internal components CG
        this.internalComponents.forEach(component => {
            let componentWeight = 0;
            // Use same weight calculation as updateTotalRocketProperties
            // Simplified version - get weight from component
            if (component.type === 'massComponent') {
                componentWeight = component.mass || 0;
            } else {
                // For other components, calculate volume and weight
                let componentVolume = 0;
                if (component.type === 'innerTube') {
                    componentVolume = this.calculateInnerTubeVolume(component);
                    const materialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * materialProps.density;
                } else if (component.type === 'bulkhead') {
                    componentVolume = this.calculateBulkheadVolume(component);
                    const materialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * materialProps.density;
                } else if (component.type === 'parachute') {
                    componentWeight = this.getParachuteTotalMassGrams(component);
                } else {
                    // Default weight calculation
                    componentWeight = component.mass || 0;
                }
            }
            
            const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
            if (parentBodyTube) {
                const parentIndex = this.bodyComponents.findIndex(bodyComp => bodyComp.id === component.parentId);
                const componentLength = this.getComponentLength(component);
                const forwardEdge = this.getBodyForwardEdgeStationFromNoseTipCm(parentIndex);
                const componentCG = forwardEdge - (component.positionFromTop || 0) - componentLength / 2;
                
                totalMoment += componentWeight * componentCG;
                totalWeight += componentWeight;
            }
        });
        
        // Calculate CG position
        const cgPosition = totalWeight > 0 ? totalMoment / totalWeight : 0;
        return cgPosition; // Position from nose tip in cm
    }
    
    // Calculate Center of Pressure (CP) position from nose tip using Barrowman equations
    private calculateCP(): number {
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        
        let rocketDiameter = this.noseCone.diameter;
        if (this.bodyComponents.length > 0) {
            rocketDiameter = this.bodyComponents[0].diameter;
        }
        const rocketRadius = rocketDiameter / 2;
        
        // Nose cone CP (depends on shape)
        const noseLength = this.noseCone.length;
        let noseCP = 0;
        
        if (this.noseCone.shape === 'conical') {
            noseCP = noseLength * (2/3); // Conical: 2/3 from tip
        } else if (this.noseCone.shape === 'ogive') {
            noseCP = noseLength * 0.466; // Ogive: ~46.6% from tip
        } else if (this.noseCone.shape === 'elliptical') {
            noseCP = noseLength * 0.5; // Elliptical: 50% from tip
        } else if (this.noseCone.shape === 'parabolic') {
            noseCP = noseLength * 0.4; // Parabolic: ~40% from tip
        } else {
            noseCP = noseLength * 0.5; // Default: 50%
        }
        
        const sh = this.getShoulderLengthCm();
        const bodyCP = this.noseCone.length + sh + bodyComponentsLength / 2;
        
        // Fin CP calculation (Barrowman method)
        this.ensureActiveFin();
        const fin = this.fins;
        let finCP = 0;
        
        if (fin && fin.count > 0 && fin.height > 0) {
            const sLeading = this.getFinRootLeadingEdgeStationFromNoseTipCm(fin);
            const meanChord = (fin.rootChord + fin.tipChord) / 2;
            finCP = sLeading + meanChord * 0.25;
        }
        
        // Weighted average of CP positions (simplified)
        // Nose contributes more at low speeds, fins at high speeds
        // For static display, use average weighting
        const noseWeight = 0.3;
        const bodyWeight = 0.2;
        const finWeight = 0.5;
        
        const totalCP = noseCP * noseWeight + bodyCP * bodyWeight + (finCP > 0 ? finCP * finWeight : 0);
        const totalWeight = noseWeight + bodyWeight + (finCP > 0 ? finWeight : 0);
        
        return totalWeight > 0
            ? totalCP / totalWeight
            : this.noseCone.length + this.getShoulderLengthCm() + bodyComponentsLength / 2;
    }
    
    // Draw CG and CP points on canvas - inside the rocket drawing
    private drawCGandCP(): void {
        const stationMassCg = this.calculateCG();
        const stationAeroCp = this.calculateCP();
        const cgPosition = stationMassCg;
        const cpPosition = stationAeroCp;

        // Get rocket dimensions
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        
        // Calculate rocket width at CG and CP positions
        const sh = this.getShoulderLengthCm();
        const getRocketWidthAtPosition = (position: number): number => {
            // Position is from nose tip (istasyon: 0 = burun ucu, artan = kuyruk)
            if (position <= this.noseCone.length) {
                const noseProgress = position / this.noseCone.length;
                if (this.noseCone.shape === 'conical') {
                    return this.noseCone.diameter * noseProgress;
                } else {
                    return this.noseCone.diameter * noseProgress;
                }
            }
            if (sh > 0 && position <= this.noseCone.length + sh) {
                return this.noseCone.shoulderDiameter;
            }
            const bodyEnd = this.noseCone.length + sh + bodyComponentsLength;
            if (position <= bodyEnd) {
                for (let j = 0; j < this.bodyComponents.length; j++) {
                    const fw = this.getBodyForwardEdgeStationFromNoseTipCm(j);
                    const tail = this.getBodyTailEdgeStationFromNoseTipCm(j);
                    if (position >= fw && position <= tail) {
                        const component = this.bodyComponents[j];
                        if (component.type === 'bodyTube') {
                            return component.diameter;
                        }
                        if (component.type === 'transition') {
                            const progress = (position - fw) / component.length;
                            const fromD = (component as any).fromDiameter || component.diameter;
                            const toD = (component as any).toDiameter || component.diameter;
                            return fromD + (toD - fromD) * progress;
                        }
                    }
                }
                return this.bodyComponents.length > 0 ? this.bodyComponents[0].diameter : this.noseCone.diameter;
            } else {
                // Beyond body - use last body component diameter
                if (this.bodyComponents.length > 0) {
                    const lastComp = this.bodyComponents[this.bodyComponents.length - 1];
                    if (lastComp.type === 'bodyTube') {
                        return lastComp.diameter;
                    } else if (lastComp.type === 'transition') {
                        return (lastComp as any).toDiameter || lastComp.diameter;
                    }
                }
                return this.noseCone.diameter;
            }
        };
        
        // Convert to canvas coordinates - roket çizim koordinat sistemine göre
        // Roket çizimi: 
        // - Body components: rocketStartX'ten başlıyor (originX - bodyLength), centerX = rocketStartX + componentLength/2
        // - Nose cone: originX'te başlıyor, centerX = originX + noseConeLength/2, tip = originX + noseConeLength
        const noseConeStartX = this.originX;
        const noseConeLengthPx = this.noseCone.length * this.scale;
        const bodyComponentsLengthPx = bodyComponentsLength * this.scale;
        const rocketStartX = noseConeStartX - bodyComponentsLengthPx; // Body başlangıcı
        const noseTipX = noseConeStartX + noseConeLengthPx; // Nose tip (en sağ)
        
        // CG ve CP pozisyonları nose tip'ten itibaren cm cinsinden
        // Pozitif değerler = nose tip'ten geriye (body içine, sola doğru)
        // Canvas'ta: nose tip sağda, body sola
        // X koordinatı: nose tip'ten geriye gidiyoruz (sola)
        const cgX = noseTipX - (cgPosition * this.scale);
        const cpX = noseTipX - (cpPosition * this.scale);
        const centerY = this.originY;
        
        // Get rocket width at CG and CP positions (in cm)
        const cgWidthCm = getRocketWidthAtPosition(cgPosition);
        const cpWidthCm = getRocketWidthAtPosition(cpPosition);
        
        // Convert to pixels (same as drawBodyTube uses: diameter * scale)
        const cgWidthPx = cgWidthCm * this.scale;
        const cpWidthPx = cpWidthCm * this.scale;
        const cgHalfWidth = cgWidthPx / 2;
        const cpHalfWidth = cpWidthPx / 2;
        
        // CG — burun/gövde varsayılanıyla uyumlu mavi (yeşil kullanılmıyor)
        this.ctx.save();
        this.ctx.fillStyle = '#2980B9';
        
        // Draw CG as a simple dot on rocket center axis
        const cgY = centerY; // Center axis of rocket
        this.ctx.beginPath();
        this.ctx.arc(cgX, cgY, 5, 0, Math.PI * 2);
        this.ctx.fill();
        
        // CG label above the point
        this.ctx.fillStyle = '#1A5276';
        this.ctx.font = 'bold 9px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'bottom';
        this.ctx.fillText('CG', cgX, cgY - 7);
        
        // CP (kırmızı) — biraz daha yumuşak kırmızı
        this.ctx.fillStyle = '#dc2626';
        
        // Draw CP as a simple dot on rocket center axis
        const cpY = centerY; // Center axis of rocket
        this.ctx.beginPath();
        this.ctx.arc(cpX, cpY, 5, 0, Math.PI * 2);
        this.ctx.fill();
        
        // CP label above the point
        this.ctx.fillStyle = '#b91c1c';
        this.ctx.fillText('CP', cpX, cpY - 5);
        
        this.ctx.restore();
    }

    private clearCanvas(): void {
        const w = this.rocketCanvasLogicalWidth;
        const h = this.rocketCanvasLogicalHeight;
        this.ctx.clearRect(0, 0, w, h);
        // Tek tip arka plan (bitmap üzerinde); şeffaflık + CSS beyazı bazen kenarlarda sert/aliased görünüme yol açabiliyor
        this.ctx.fillStyle = '#f4f6f9';
        this.ctx.fillRect(0, 0, w, h);
    }

    private drawRulers(): void {
        const rulerSize = 30;
        
        // Sol cetvel (dikey)
        this.ctx.fillStyle = '#e8ecf2';
        this.ctx.fillRect(0, 0, rulerSize, this.rocketCanvasLogicalHeight);
        
        // Üst cetvel (yatay)
        this.ctx.fillRect(0, 0, this.rocketCanvasLogicalWidth, rulerSize);
        
        // Cetvel çizgileri
        this.ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
        this.ctx.lineWidth = 1;
        
        // Sol cetvel çizgileri
        this.ctx.beginPath();
        this.ctx.moveTo(rulerSize, 0);
        this.ctx.lineTo(rulerSize, this.rocketCanvasLogicalHeight);
        this.ctx.stroke();
        
        // Üst cetvel çizgileri
        this.ctx.beginPath();
        this.ctx.moveTo(0, rulerSize);
        this.ctx.lineTo(this.rocketCanvasLogicalWidth, rulerSize);
        this.ctx.stroke();
        
        // Dinamik ölçek hesaplama - ızgara ile aynı mantık
        const getStepSize = (scale) => {
            const minPixelSpacing = 40;
            const possibleSteps = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
            
            for (let step of possibleSteps) {
                if (step * scale >= minPixelSpacing) {
                    return step;
                }
            }
            return 1000; // Fallback
        };
        
        const stepSize = getStepSize(this.scale);
        const pixelStep = stepSize * this.scale;
        
        // Ölçek işaretleri ve sayıları
        this.ctx.fillStyle = '#475569';
        this.ctx.font = '10px Arial';
        this.ctx.textAlign = 'center';
        
        // Get unit info for displaying values
        const unitInfo = this.getUnitSystemInfo();
        const currentSystem = this.getCurrentUnitSystem();
        
        // Determine decimal precision based on unit system
        // MKS (meters) needs decimal places, others can use integers
        const getDisplayValue = (value: number): string => {
            if (currentSystem === 'MKS') {
                // For MKS, use 2 decimal places for small values, 1 for medium, 0 for large
                if (Math.abs(value) < 1) {
                    return value.toFixed(2);
                } else if (Math.abs(value) < 10) {
                    return value.toFixed(1);
                } else {
                    return value.toFixed(0);
                }
            } else {
                return value.toFixed(0);
            }
        };
        
        // Sol cetvel ölçekleri (Y ekseni) - originY'den başlayarak
        const startY = Math.floor((rulerSize - this.originY) / pixelStep) * pixelStep + this.originY;
        for (let y = startY; y < this.rocketCanvasLogicalHeight; y += pixelStep) {
            const distanceCm = (y - this.originY) / this.scale; // distance in cm
            if (Math.abs(distanceCm) >= 0.1) { // 0'a çok yakın değerleri atla
                // Convert from cm to current unit system
                const distanceInM = distanceCm / 100; // cm to m
                const convertedDistance = this.convertLengthFromMKS(distanceInM);
                
                this.ctx.beginPath();
                this.ctx.moveTo(rulerSize - 10, y);
                this.ctx.lineTo(rulerSize, y);
                this.ctx.stroke();
                
                this.ctx.fillText(getDisplayValue(convertedDistance), rulerSize/2, y + 3);
            }
        }
        
        // Üst cetvel ölçekleri (X ekseni) - originX'den başlayarak
        const startX = Math.floor((rulerSize - this.originX) / pixelStep) * pixelStep + this.originX;
        for (let x = startX; x < this.rocketCanvasLogicalWidth; x += pixelStep) {
            const distanceCm = (x - this.originX) / this.scale; // distance in cm
            if (Math.abs(distanceCm) >= 0.1) { // 0'a çok yakın değerleri atla
                // Convert from cm to current unit system
                const distanceInM = distanceCm / 100; // cm to m
                const convertedDistance = this.convertLengthFromMKS(distanceInM);
                
                this.ctx.beginPath();
                this.ctx.moveTo(x, rulerSize - 10);
                this.ctx.lineTo(x, rulerSize);
                this.ctx.stroke();
                
                this.ctx.fillText(getDisplayValue(convertedDistance), x, rulerSize/2);
            }
        }
        
        // Merkez işaretleri (0,0) - origin pozisyonunda
        this.ctx.fillStyle = '#c2410c';
        this.ctx.font = '12px Arial';
        this.ctx.fillText('0', rulerSize/2, this.originY + 3);
        this.ctx.fillText('0', this.originX, rulerSize/2);
        
        // Cetvel birim etiketleri için köşe kutusu
        this.ctx.fillStyle = '#e8ecf2';
        this.ctx.fillRect(0, 0, rulerSize, rulerSize);
        this.ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
        this.ctx.strokeRect(0, 0, rulerSize, rulerSize);
        
        // Birim etiketi - köşe kutusunun tam ortasında
        this.ctx.fillStyle = '#334155';
        this.ctx.font = 'bold 16px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        // Köşe kutusunun tam ortasına yaz
        this.ctx.fillText(unitInfo.lengthSymbol, rulerSize / 2, rulerSize / 2);
    }

    private drawGrid(): void {
        const rulerSize = 30;
        
        // Dinamik ızgara boyutu hesaplama - minimum 40 piksel aralık
        const getGridSize = (scale) => {
            const minPixelSpacing = 40;
            const possibleSteps = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
            
            for (let step of possibleSteps) {
                if (step * scale >= minPixelSpacing) {
                    return step;
                }
            }
            return 1000; // Fallback
        };
        
        const gridSize = getGridSize(this.scale);
        const pixelGridSize = gridSize * this.scale;
        
        this.ctx.strokeStyle = 'rgba(100, 116, 139, 0.2)';
        this.ctx.lineWidth = 1;
        
        // Sol kenardan başlayarak dikey çizgileri çiz
        const startX = Math.floor((rulerSize - this.originX) / pixelGridSize) * pixelGridSize + this.originX;
        for (let x = startX; x < this.rocketCanvasLogicalWidth; x += pixelGridSize) {
            this.ctx.beginPath();
            this.ctx.moveTo(x, rulerSize);
            this.ctx.lineTo(x, this.rocketCanvasLogicalHeight);
            this.ctx.stroke();
        }
        
        // Üst kenardan başlayarak yatay çizgileri çiz
        const startY = Math.floor((rulerSize - this.originY) / pixelGridSize) * pixelGridSize + this.originY;
        for (let y = startY; y < this.rocketCanvasLogicalHeight; y += pixelGridSize) {
            this.ctx.beginPath();
            this.ctx.moveTo(rulerSize, y);
            this.ctx.lineTo(this.rocketCanvasLogicalWidth, y);
            this.ctx.stroke();
        }
    }

    private drawRocket(): void {
        // Bölüm 4: Hassas Bileşen Konumlandırma Mimarisi
        // Ana drawRocket fonksiyonu "beyin" rolündedir - tüm parçaların genel yerleşiminden sorumludur
        
        // Tüm body components'lerin uzunluklarını topla
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        
        // Motor gövdenin içinde olduğu için toplam uzunluğa dahil edilmez
        const totalRocketLength = this.noseCone.length + bodyComponentsLength + (this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0);
        
        // Roket boyutlarını hesapla (piksel cinsinden)
        const noseConeLength = this.noseCone.length * this.scale;
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength * this.scale : 0;
        const engineLengthPx = (this.engine.length / 10) * this.scale; // mm'yi cm'ye çevir
        const totalRocketLengthPx = noseConeLength + (bodyComponentsLength * this.scale) + shoulderLength;
        
        // Maksimum genişliği hesapla
        const bodyComponentsMaxWidth = this.bodyComponents.reduce((max, component) => {
            if (component.type === 'bodyTube') {
                return Math.max(max, component.diameter);
            } else if (component.type === 'transition') {
                return Math.max(max, component.fromDiameter, component.toDiameter);
            }
            return max;
        }, 0);
        
        const maxWidth = Math.max(
            this.noseCone.diameter, 
            bodyComponentsMaxWidth,
            this.noseCone.shoulderEnabled ? this.noseCone.shoulderDiameter : 0
        );
        const rocketWidth = maxWidth * this.scale;
        
        // Nose cone'u x=0'da konumlandırmak için başlangıç noktası
        const noseConeStartX = this.originX;
        
        // Body components'leri nose cone'dan önce konumlandır
        const bodyComponentsLengthPx = bodyComponentsLength * this.scale;
        
        // Body components'lerin başlangıç noktası (nose cone'dan geriye doğru)
        const rocketStartX = noseConeStartX - bodyComponentsLengthPx;
        
        // Bileşenleri sıralı şekilde konumlandır
        let currentX = rocketStartX;
        
        // Önce motoru çiz (gövdenin arkasından başlayarak)
        // Seçilen gövde tüpünü bul (veya son gövde tüpünü varsayılan olarak kullan)
        if (this.engine) {
            let selectedBodyTube = null;
            if (this.engine.parentBodyId) {
                selectedBodyTube = this.bodyComponents.find(comp => comp.id === this.engine.parentBodyId && comp.type === 'bodyTube');
            }
            
            // Eğer seçili gövde yoksa, son gövde tüpünü kullan
            if (!selectedBodyTube) {
                const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
                selectedBodyTube = bodyTubes.length > 0 ? bodyTubes[bodyTubes.length - 1] : null;
            }
            
            if (selectedBodyTube) {
                // Seçilen gövde tüpünün konumunu hesapla
                let selectedBodyTubeStartX = rocketStartX;
                const selectedBodyTubeIndex = this.bodyComponents.findIndex(comp => comp.id === selectedBodyTube.id);
                for (let i = 0; i < selectedBodyTubeIndex; i++) {
                    selectedBodyTubeStartX += this.bodyComponents[i].length * this.scale;
                }
                
                const tailStation = this.getBodyTailEdgeStationFromNoseTipCm(selectedBodyTubeIndex);
                const centerStation = this.getEngineCgFromNoseTipCm();
                const engineCenterX = selectedBodyTubeStartX + (tailStation - centerStation) * this.scale;
                const engineCenterY = this.originY;
                
                // Motoru çiz
                this.drawEngine(engineCenterX, engineCenterY, (this.engine.diameter / 10) * this.scale, engineLengthPx); // mm'yi cm'ye çevir
            }
        }
        
        // Sonra gövde bileşenlerini çiz
        this.bodyComponents.forEach((component, index) => {
            const componentLength = component.length * this.scale;
            const componentCenterX = currentX + (componentLength / 2);
            const componentCenterY = this.originY;
            
            // En sondaki tüp mü kontrol et
            const isLastTube = index === this.bodyComponents.length - 1 && component.type === 'bodyTube';
            
            if (component.type === 'bodyTube') {
                this.drawBodyTube(componentCenterX, componentCenterY, component.diameter * this.scale, componentLength, component, isLastTube);
            } else if (component.type === 'transition') {
                this.drawTransition(componentCenterX, componentCenterY, component.fromDiameter * this.scale, component.toDiameter * this.scale, componentLength, component);
            }
            
            currentX += componentLength;
        });
        
        // Shoulder - nose cone ile ilk gövde parçası arasında (eğer varsa)
        if (this.noseCone.shoulderEnabled && this.bodyComponents.length > 0) {
            const shoulderCenterX = noseConeStartX - (shoulderLength / 2);
            const shoulderCenterY = this.originY;
            this.drawShoulder(shoulderCenterX, shoulderCenterY, this.noseCone.shoulderDiameter * this.scale, shoulderLength);
        }
        
        // Nose Cone - roketin ucunda
        const noseConeCenterX = noseConeStartX + (noseConeLength / 2);
        const noseConeCenterY = this.originY;
        this.drawNoseCone(noseConeCenterX, noseConeCenterY, this.noseCone.diameter * this.scale, noseConeLength);
        
        // Internal Components - gövde tüplerinin içinde
        this.drawInternalComponents(rocketStartX, this.originY);
        
        // Etiketler için merkez koordinatları
        const labelsCenterX = this.originX;
        const labelsCenterY = this.originY;
        this.drawScaleLabels(labelsCenterX, labelsCenterY, rocketWidth, totalRocketLengthPx);
    }

    private drawInternalComponents(rocketStartX: number, centerY: number): void {
        // Internal components'leri çiz
        // NoseCone'un ucunun X koordinatını hesapla (sınır olarak kullanılacak)
        const noseConeStartX = this.originX;
        const noseConeLengthPx = this.noseCone.length * this.scale;
        const noseConeTipX = noseConeStartX + noseConeLengthPx; // NoseCone'un ucu (en sağ nokta)
        
        this.internalComponents.forEach(component => {
            // Parent body tube'u bul
            const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
            if (!parentBodyTube) return;

            // Parent body tube'un motor tarafındaki başlangıç X koordinatını hesapla
            let parentStartX = rocketStartX;
            const parentIndex = this.bodyComponents.findIndex(bodyComp => bodyComp.id === component.parentId);
            for (let i = 0; i < parentIndex; i++) {
                parentStartX += this.bodyComponents[i].length * this.scale;
            }

            // Base position (offset olmadan)
            const basePosition = component.positionFromTop;
            
            // Bileşenin kendi uzunluğu (cm ve piksel cinsinden)
            const componentLengthCm = this.getComponentLength(component);
            const componentLengthPx = componentLengthCm * this.scale;
            
            // DOĞRU HESAPLAMA:
            // 1. Ebeveynin sağ (burun konisi) ucundan başla: `parentStartX + (parentBodyTube.length * this.scale)`
            // 2. Bileşenin base pozisyonu kadar sola gel: `- (basePosition * this.scale)`
            // 3. Bu nokta bileşenin sağ kenarıdır. Merkeze gelmek için yarım bileşen uzunluğu daha sola git: `- (componentLengthPx / 2)`
            // 4. Offset değerini ekle (pozitif offset = sağa, negatif offset = sola)
            // Hareket hızını daha makul seviyeye ayarla
            const offsetMultiplier = 0.5;
            let componentCenterX = (parentStartX + (parentBodyTube.length * this.scale)) - (basePosition * this.scale) - (componentLengthPx / 2) + (((component.positionOffset || 0) * offsetMultiplier) * this.scale);
            
            // Bileşenin sağ kenarının X koordinatı
            const componentRightEdgeX = componentCenterX + (componentLengthPx / 2);
            
            // Bileşenin sağ kenarı NoseCone ucunu geçmemeli
            if (componentRightEdgeX > noseConeTipX) {
                // Bileşeni NoseCone ucuna kadar geri çek
                const maxComponentCenterX = noseConeTipX - (componentLengthPx / 2);
                componentCenterX = maxComponentCenterX;
            }
            let componentCenterY = centerY;
            if (component.type === 'shockCord') {
                componentCenterY = centerY - ((component.verticalOffset || 0) * this.scale);
            }
            
            // Vurgulama kontrolü
            const isHighlighted = this.highlightedComponentId === 'internalComponents' || this.highlightedComponentId == component.id;

            // Component tipine göre çiz
            switch (component.type) {
                case 'innerTube':
                    this.drawInnerTube(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'bulkhead':
                    this.drawBulkhead(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'engineBlock':
                    this.drawEngineBlock(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'parachute':
                    this.drawParachute(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'shockCord':
                    this.drawShockCord(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'massComponent':
                    this.drawMassComponent(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
                case 'avionicsPart':
                    this.drawAvionicsPart(componentCenterX, componentCenterY, component, isHighlighted);
                    break;
            }
        });
    }

    private drawInnerTube(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const halfWidth = (component.outerDiameter * this.scale) / 2;
        const halfLength = (component.length * this.scale) / 2;
        
        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        this.ctx.strokeStyle = isHighlighted ? '#3498db' : resolvedColor; // Vurgulanmışsa mavi, değilse kahverengi
        this.ctx.lineWidth = isHighlighted ? 3 : 2;
        this.ctx.strokeRect(
            centerX - halfLength,
            centerY - halfWidth,
            component.length * this.scale,
            component.outerDiameter * this.scale
        );
    }

    private drawBulkhead(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
        if (!parentBodyTube) return;

        const outerDiameter = component.outerDiameter || parentBodyTube.diameter;
        const innerDiameter = component.innerDiameter || 0;
        const halfOuterWidth = (outerDiameter * this.scale) / 2;
        const halfInnerWidth = (innerDiameter * this.scale) / 2;
        const thickness = (component.thickness / 10) * this.scale; // mm'yi cm'ye çevir ve ölçekle

        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const color = isHighlighted ? '#3498db' : resolvedColor; // Vurgulanmışsa mavi, değilse ahşap/kontrplak rengi
        this.ctx.fillStyle = color;

        // Dış dikdörtgeni çiz
        this.ctx.fillRect(centerX - thickness / 2, centerY - halfOuterWidth, thickness, halfOuterWidth * 2);
        
        // Eğer iç çap varsa, iç kısmı temizle (halka şekli oluştur)
        if (innerDiameter > 0) {
            this.ctx.clearRect(centerX - thickness / 2, centerY - halfInnerWidth, thickness, halfInnerWidth * 2);
            // İç kenarları tekrar çiz
            this.ctx.strokeStyle = color;
            this.ctx.lineWidth = isHighlighted ? 3 : 2;
            this.ctx.strokeRect(centerX - thickness / 2, centerY - halfInnerWidth, thickness, halfInnerWidth * 2);
        }
    }

    private drawEngineBlock(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
        if (!parentBodyTube) return;

        const outerDiameter = component.outerDiameter || parentBodyTube.diameter;
        const innerDiameter = component.innerDiameter || 0;
        const halfOuterWidth = (outerDiameter * this.scale) / 2;
        const halfInnerWidth = (innerDiameter * this.scale) / 2;
        const thickness = (component.thickness / 10) * this.scale; // mm'yi cm'ye çevir ve ölçekle
        
        // Motor bloğu için renk
        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const color = isHighlighted ? '#3498db' : resolvedColor; // Vurgulanmışsa mavi, değilse daha koyu ahşap
        this.ctx.fillStyle = color;

        // Dış dikdörtgeni çiz
        this.ctx.fillRect(centerX - thickness / 2, centerY - halfOuterWidth, thickness, halfOuterWidth * 2);
        
        // Eğer iç çap varsa, iç kısmı temizle (halka şekli oluştur)
        if (innerDiameter > 0) {
            this.ctx.clearRect(centerX - thickness / 2, centerY - halfInnerWidth, thickness, halfInnerWidth * 2);
            // İç kenarları tekrar çiz
            this.ctx.strokeStyle = color;
            this.ctx.lineWidth = isHighlighted ? 3 : 2;
            this.ctx.strokeRect(centerX - thickness / 2, centerY - halfInnerWidth, thickness, halfInnerWidth * 2);
        }
    }

    private drawParachute(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const halfWidth = (component.packedDiameter * this.scale) / 2;
        const halfLength = (component.packedLength * this.scale) / 2;
        
        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const color = isHighlighted ? '#3498db' : resolvedColor; // Vurgulanmışsa mavi, değilse kırmızı
        this.ctx.strokeStyle = color;
        this.ctx.fillStyle = color;
        this.ctx.lineWidth = isHighlighted ? 2.5 : 1.5;

        // Önce dış elipsi çiz (bileşenin gerçek boyutları)
        this.ctx.beginPath();
        this.ctx.ellipse(centerX, centerY, halfLength, halfWidth, 0, 0, 2 * Math.PI);
        this.ctx.stroke();

        // Elipsin içine düzgün paraşüt çizimi
        // Kanopi (yarım daire) - elipsin merkezine yakın
        const canopyRadius = halfWidth * 0.7; // Elipsin genişliğinin %70'i
        const canopyCenterY = centerY - halfLength * 0.1; // Elipsin üst kısmından biraz aşağıda
        
        this.ctx.beginPath();
        this.ctx.arc(centerX, canopyCenterY, canopyRadius, Math.PI, 0); // Üst yarım daire
        this.ctx.closePath(); // Altını düz bir çizgiyle kapat
        this.ctx.stroke();

        // Paraşüt ipleri - elipsin alt yarısında
        const bottomPointY = centerY + halfLength * 0.3; // Elipsin alt kısmında
        
        this.ctx.beginPath();
        // Sol ip
        this.ctx.moveTo(centerX - canopyRadius, canopyCenterY);
        this.ctx.lineTo(centerX, bottomPointY);
        // Sağ ip
        this.ctx.moveTo(centerX + canopyRadius, canopyCenterY);
        this.ctx.lineTo(centerX, bottomPointY);
        // Orta ip
        this.ctx.moveTo(centerX, canopyCenterY);
        this.ctx.lineTo(centerX, bottomPointY);
        this.ctx.stroke();
    }

    private getShockCordTriangleMetrics(): { widthCm: number; widthPx: number; heightPx: number } {
        const baseWidthCm = 2;
        const baseHeightCm = 2.5;
        const minWidthPx = 6;
        const minHeightPx = 8;

        const widthPx = Math.max(baseWidthCm * this.scale, minWidthPx);
        const heightPx = Math.max(baseHeightCm * this.scale, minHeightPx);

        return {
            widthCm: widthPx / this.scale,
            widthPx,
            heightPx
        };
    }

    private drawShockCord(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        this.ctx.save();

        const safeLengthCm = Math.max(component.length || 0, 1);
        const lineLengthPx = safeLengthCm * this.scale;

        const triangleMetrics = this.getShockCordTriangleMetrics();
        const triangleWidthPx = triangleMetrics.widthPx;
        const triangleHeightPx = triangleMetrics.heightPx;

        const lineStartX = centerX - (lineLengthPx / 2);
        const lineEndX = centerX + (lineLengthPx / 2);

        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const lineColor = isHighlighted ? '#3498db' : resolvedColor;
        const triangleFill = isHighlighted ? '#5DADE2' : this.adjustColorBrightness(resolvedColor, 1.2);
        const triangleOutline = isHighlighted ? '#2E86C1' : this.adjustColorBrightness(resolvedColor, 0.85);

        // Draw connecting line
        this.ctx.strokeStyle = lineColor;
        this.ctx.lineWidth = isHighlighted ? 2.5 : 2;
        this.ctx.beginPath();
        this.ctx.moveTo(lineStartX, centerY);
        this.ctx.lineTo(lineEndX, centerY);
        this.ctx.stroke();

        // Draw left triangle (pointing left)
        this.ctx.fillStyle = triangleFill;
        this.ctx.strokeStyle = triangleOutline;
        this.ctx.lineWidth = isHighlighted ? 2 : 1.5;
        this.ctx.beginPath();
        this.ctx.moveTo(lineStartX, centerY);
        this.ctx.lineTo(lineStartX - triangleWidthPx, centerY - triangleHeightPx / 2);
        this.ctx.lineTo(lineStartX - triangleWidthPx, centerY + triangleHeightPx / 2);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.stroke();

        // Draw right triangle (pointing right)
        this.ctx.beginPath();
        this.ctx.moveTo(lineEndX, centerY);
        this.ctx.lineTo(lineEndX + triangleWidthPx, centerY - triangleHeightPx / 2);
        this.ctx.lineTo(lineEndX + triangleWidthPx, centerY + triangleHeightPx / 2);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.stroke();

        this.ctx.restore();
    }

    private drawMassComponent(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const width = component.length * this.scale;
        const height = component.diameter * this.scale;
        
        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const color = isHighlighted ? '#3498db' : resolvedColor; // Vurgulanmışsa mavi, değilse metalik gri
        this.ctx.fillStyle = color;

        // Ağırlık bloğunu temsil eden dolu bir dikdörtgen
        this.ctx.fillRect(centerX - width / 2, centerY - height / 2, width, height);

        // Kütle değerini üzerine yaz - birim sistemine göre dönüştür
        this.ctx.fillStyle = '#FFFFFF';
        // Yazı boyutunu ölçekten etkilenmeyecek şekilde ayarla ama çok küçük olmasını engelle
        const fontSize = Math.max(8, Math.min(width * 0.4, height * 0.4));
        this.ctx.font = `bold ${fontSize}px Arial`;
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        
        // Mass component'in değeri gram cinsinden saklanıyor, birim sistemine göre dönüştür
        const massInKg = component.mass / 1000; // g to kg
        const convertedMass = this.convertMassFromMKS(massInKg);
        const unitInfo = this.getUnitSystemInfo();
        const massText = `${convertedMass.toFixed(1)}${unitInfo.massSymbol}`;
        this.ctx.fillText(massText, centerX, centerY);
    }

    private drawAvionicsPart(centerX: number, centerY: number, component: any, isHighlighted: boolean = false): void {
        const widthCm = Math.max(component.width || 0, 0.1);
        const heightCm = Math.max(component.height || 0, 0.1);
        const widthPx = widthCm * this.scale;
        const heightPx = heightCm * this.scale;

        const defaultColor = this.getInternalComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        const strokeColor = isHighlighted ? '#3498db' : resolvedColor;
        const lineWidth = isHighlighted ? 2.5 : 1.8;

        this.ctx.save();
        this.ctx.translate(centerX, centerY);
        this.renderAvionicsShape(this.ctx, component.shape || 'rectangle', widthPx, heightPx, { strokeColor, lineWidth });
        this.ctx.restore();

    }

    private renderAvionicsShape(
        ctx: CanvasRenderingContext2D,
        shape: string,
        widthPx: number,
        heightPx: number,
        options: { fillColor?: string; strokeColor?: string; lineWidth?: number } = {}
    ): void {
        const safeWidth = Math.max(widthPx, 6);
        const safeHeight = Math.max(heightPx, 6);
        const fillColor = options.fillColor ?? 'rgba(255, 255, 255, 0)';
        const strokeColor = options.strokeColor ?? '#2980B9';
        const lineWidth = options.lineWidth ?? 2;

        ctx.beginPath();

        switch (shape) {
            case 'rectangle':
                ctx.rect(-safeWidth / 2, -safeHeight / 2, safeWidth, safeHeight);
                break;
            case 'circle':
                ctx.ellipse(0, 0, safeWidth / 2, safeHeight / 2, 0, 0, Math.PI * 2);
                break;
            case 'triangle':
                this.traceScaledPolygon(ctx, 3, safeWidth, safeHeight, -Math.PI / 2);
                break;
            case 'pentagon':
                this.traceScaledPolygon(ctx, 5, safeWidth, safeHeight);
                break;
            case 'hexagon':
                this.traceScaledPolygon(ctx, 6, safeWidth, safeHeight);
                break;
            default:
                ctx.rect(-safeWidth / 2, -safeHeight / 2, safeWidth, safeHeight);
                break;
        }

        ctx.fillStyle = fillColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineWidth;
        ctx.fill();
        ctx.stroke();
    }

    private traceScaledPolygon(ctx: CanvasRenderingContext2D, sides: number, widthPx: number, heightPx: number, rotation: number = 0): void {
        if (sides < 3) {
            ctx.rect(-widthPx / 2, -heightPx / 2, widthPx, heightPx);
            return;
        }

        for (let i = 0; i < sides; i++) {
            const angle = (2 * Math.PI * i) / sides + rotation;
            const x = Math.cos(angle) * (widthPx / 2);
            const y = Math.sin(angle) * (heightPx / 2);
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.closePath();
    }

    private updateAvionicsPreview(component: any): void {
        const canvas = document.getElementById(`avionics-preview-${component.id}`) as HTMLCanvasElement | null;
        if (!canvas) {
            return;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return;
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Arka plan
        ctx.save();
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        const width = Math.max(component.width || 0.1, 0.1);
        const height = Math.max(component.height || 0.1, 0.1);
        const scale = Math.min((canvas.width * 0.65) / width, (canvas.height * 0.55) / height);
        const widthPx = width * scale;
        const heightPx = height * scale;

        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2.5);
        this.renderAvionicsShape(ctx, component.shape || 'rectangle', widthPx, heightPx, {
            fillColor: 'rgba(255, 255, 255, 0)',
            strokeColor: '#5DADE2',
            lineWidth: 2.4
        });
        this.drawAvionicsPreviewDimensions(ctx, widthPx, heightPx, width, height);
        ctx.restore();
    }

    private drawAvionicsPreviewDimensions(
        ctx: CanvasRenderingContext2D,
        widthPx: number,
        heightPx: number,
        widthCm: number,
        heightCm: number
    ): void {
        const lineColor = '#d1f9ff';
        const textColor = '#e0f2fe';
        const arrowSize = 6;
        const offset = 18;

        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.fillStyle = textColor;
        ctx.lineWidth = 1;
        ctx.font = '600 11px "Segoe UI", Arial';

        // Horizontal dimension (width)
        const bottomY = heightPx / 2 + offset;
        ctx.beginPath();
        ctx.moveTo(-widthPx / 2, bottomY);
        ctx.lineTo(widthPx / 2, bottomY);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-widthPx / 2, bottomY);
        ctx.lineTo(-widthPx / 2 + arrowSize, bottomY - arrowSize / 1.8);
        ctx.moveTo(-widthPx / 2, bottomY);
        ctx.lineTo(-widthPx / 2 + arrowSize, bottomY + arrowSize / 1.8);
        ctx.moveTo(widthPx / 2, bottomY);
        ctx.lineTo(widthPx / 2 - arrowSize, bottomY - arrowSize / 1.8);
        ctx.moveTo(widthPx / 2, bottomY);
        ctx.lineTo(widthPx / 2 - arrowSize, bottomY + arrowSize / 1.8);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        // Convert width from cm to current unit system
        const widthInM = widthCm / 100; // cm to m
        const convertedWidth = this.convertLengthFromMKS(widthInM);
        const unitInfo = this.getUnitSystemInfo();
        ctx.fillText(`${convertedWidth.toFixed(1)} ${unitInfo.lengthSymbol}`, 0, bottomY + 6);

        // Vertical dimension (height)
        const leftX = -widthPx / 2 - offset;
        ctx.beginPath();
        ctx.moveTo(leftX, -heightPx / 2);
        ctx.lineTo(leftX, heightPx / 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(leftX, -heightPx / 2);
        ctx.lineTo(leftX - arrowSize / 1.8, -heightPx / 2 + arrowSize);
        ctx.moveTo(leftX, -heightPx / 2);
        ctx.lineTo(leftX + arrowSize / 1.8, -heightPx / 2 + arrowSize);
        ctx.moveTo(leftX, heightPx / 2);
        ctx.lineTo(leftX - arrowSize / 1.8, heightPx / 2 - arrowSize);
        ctx.moveTo(leftX, heightPx / 2);
        ctx.lineTo(leftX + arrowSize / 1.8, heightPx / 2 - arrowSize);
        ctx.stroke();

        ctx.save();
        ctx.translate(leftX - 12, 0);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        // Convert height from cm to current unit system
        const heightInM = heightCm / 100; // cm to m
        const convertedHeight = this.convertLengthFromMKS(heightInM);
        // Reuse unitInfo from above, no need to redeclare
        ctx.fillText(`${convertedHeight.toFixed(1)} ${unitInfo.lengthSymbol}`, 0, 0);
        ctx.restore();

        ctx.restore();
    }

    private updateAvionicsHeader(component: any): void {
        const section = document.querySelector(`.component-section[data-component-id="${component.id}"][data-component-type="avionicsPart"]`);
        if (!section) {
            return;
        }
        const headerTitle = section.querySelector('.component-header h4');
        if (headerTitle) {
            headerTitle.textContent = component.name && component.name.trim().length > 0 ? component.name.trim() : 'Aviyonik Parça';
        }
    }

    private escapeHtml(value: string): string {
        if (value === null || value === undefined) {
            return '';
        }
        return value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
    private drawNoseCone(centerX: number, centerY: number, width: number, length: number): void {
        const halfWidth = width / 2;
        const halfLength = length / 2;
        
        // Duvar kalınlığını piksel cinsinden hesapla
        // 0.5 piksellik bir taban ekleyerek minimum görünürlüğü sağla
        const baseWidth = 0.5; 
        const wallThicknessPx = baseWidth + (this.noseCone.wallThickness / 10) * this.scale;
        
        // Eğer kalınlık çaptan büyükse, çizimi engelle
        if (wallThicknessPx >= halfWidth * 2) return;
        
        // Vurgulama kontrolü
        const isHighlighted = this.highlightedComponentId === 'noseCone';
        
        const defaultColor = this.getNoseConeDefaultColor();
        const resolvedColor = this.resolveComponentColor(this.noseCone.useDefaultColor, this.noseCone.customColor, defaultColor);
        const strokeColor = isHighlighted ? '#3498db' : resolvedColor;
        
        this.ctx.strokeStyle = strokeColor;
        this.ctx.lineWidth = isHighlighted ? wallThicknessPx * 1.5 : wallThicknessPx;
        
        if (this.noseCone.shape === 'conical') {
            // Bu hesaplamalar doğru ve aynı kalıyor
            const drawingR = halfWidth - (wallThicknessPx / 2);
            const tipRadiusPx = (this.noseCone.tipRadius / 10) * this.scale;
            const maxTipRadius = Math.min(tipRadiusPx, drawingR, length / 2);

            // Geometrik noktaları tanımla - verilen centerX'e göre simetrik çizim
            const basePoint1 = { x: centerX - halfLength, y: centerY - drawingR }; // Sol taban
            const tipPoint = { x: centerX + halfLength, y: centerY };             // Sivri uç
            const basePoint2 = { x: centerX - halfLength, y: centerY + drawingR }; // Sağ taban
            
            // YENİ VE BASİTLEŞTİRİLMİŞ ÇİZİM MANTIĞI
            this.ctx.beginPath();
            
            // 1. Sol alttaki taban noktasından başla
            this.ctx.moveTo(basePoint1.x, basePoint1.y);
            
            // 2. TEK bir arcTo komutu ile sivri uca git ve diğer taban noktasına yönel.
            // Bu komut, basePoint1'den tipPoint'e giden çizgi ile
            // tipPoint'ten basePoint2'ye giden çizgi arasına pürüzsüz bir yay çizer.
            this.ctx.arcTo(tipPoint.x, tipPoint.y, basePoint2.x, basePoint2.y, maxTipRadius);
            
            // 3. Diğer taban noktasına çizgiyi tamamla. arcTo bunu zaten yaptığı için bu satır bile gereksiz olabilir
            // ancak yolun kesin tamamlanması için ekleyelim.
            this.ctx.lineTo(basePoint2.x, basePoint2.y);
            
            // 4. Yolu kapat. Bu komut, son nokta olan basePoint2'den
            // başlangıç noktası olan basePoint1'e DÜZ bir çizgi çeker.
            // İşte kaybolan dikey çizgi bu komutla geri gelecek!
            this.ctx.closePath();
            
            // Check internal structure for drawing method
            if (this.noseCone.internalStructure === 'solid') {
                // Fill solid structure with material color
                this.ctx.fillStyle = resolvedColor;
                this.ctx.fill();
            } else {
                // Stroke hollow structure
                this.ctx.stroke();
            }
        } else if (this.noseCone.shape === 'ogive') {
            const L = length;
            const R = halfWidth;
            
            // Çizim yarıçapını kalınlığın yarısı kadar içeri kaydır
            const drawingR = R - (wallThicknessPx / 2);
            
            // Formülü kaydırılmış yarıçapa göre yeniden hesapla
            const rho = (drawingR * drawingR + L * L) / (2 * drawingR);
            
            const numPoints = 100;
            
            this.ctx.beginPath();
            // Üst yarıyı çiz
            for (let i = 0; i <= numPoints; i++) {
                const currentX_fromTip = (i / numPoints) * L;
                const currentY = Math.sqrt(rho * rho - Math.pow(L - currentX_fromTip, 2)) + drawingR - rho;
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY - currentY;
                if (i === 0) this.ctx.moveTo(canvasX, canvasY);
                else this.ctx.lineTo(canvasX, canvasY);
            }
            
            // Alt yarıyı çiz
            for (let i = numPoints; i >= 0; i--) {
                const currentX_fromTip = (i / numPoints) * L;
                const currentY = Math.sqrt(rho * rho - Math.pow(L - currentX_fromTip, 2)) + drawingR - rho;
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY + currentY;
                this.ctx.lineTo(canvasX, canvasY);
            }
            
            this.ctx.closePath();
            
            // Check internal structure for drawing method
            if (this.noseCone.internalStructure === 'solid') {
                // Fill solid structure with material color
                this.ctx.fillStyle = resolvedColor;
                this.ctx.fill();
            } else {
                // Stroke hollow structure
                this.ctx.stroke();
            }
        } else if (this.noseCone.shape === 'parabolic') {
            // Parabolik şekil, Power Series'in n=0.5 olan özel bir halidir.
            const L = length;
            const R = halfWidth;
            const drawingR = R - (wallThicknessPx / 2);
            const n = 0.5; // Parabolik için n = 0.5
            
            this.ctx.beginPath();
            const numPoints = 100;

            // Üst yarıyı çiz
            for (let i = 0; i <= numPoints; i++) {
                const currentX_fromTip = (i / numPoints) * L;
                const currentY = drawingR * Math.pow(currentX_fromTip / L, n);
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY - currentY;
                if (i === 0) this.ctx.moveTo(canvasX, canvasY);
                else this.ctx.lineTo(canvasX, canvasY);
            }
            
            // Alt yarıyı çiz
            for (let i = numPoints; i >= 0; i--) {
                const currentX_fromTip = (i / numPoints) * L;
                const currentY = drawingR * Math.pow(currentX_fromTip / L, n);
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY + currentY;
                this.ctx.lineTo(canvasX, canvasY);
            }
            
            this.ctx.closePath();
            
            // Check internal structure for drawing method
            if (this.noseCone.internalStructure === 'solid') {
                // Fill solid structure with material color
                this.ctx.fillStyle = resolvedColor;
                this.ctx.fill();
            } else {
                // Stroke hollow structure
                this.ctx.stroke();
            }
        } else if (this.noseCone.shape === 'haack') {
            // Power Series (n=0.75) formülünü uygula. 'haack' için bu yaygın bir yaklaşımdır.
            const L = length;
            const R = halfWidth;
            const drawingR = R - (wallThicknessPx / 2);
            const n = 0.75; // Güç serisi üssü
            
            this.ctx.beginPath();
            const numPoints = 100;

            // Üst yarıyı çiz
            for (let i = 0; i <= numPoints; i++) {
                const currentX_fromTip = (i / numPoints) * L;
                // y(x) = R * (x/L)^n formülü
                const currentY = drawingR * Math.pow(currentX_fromTip / L, n);
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY - currentY;
                if (i === 0) this.ctx.moveTo(canvasX, canvasY);
                else this.ctx.lineTo(canvasX, canvasY);
            }
            
            // Alt yarıyı çiz
            for (let i = numPoints; i >= 0; i--) {
                const currentX_fromTip = (i / numPoints) * L;
                const currentY = drawingR * Math.pow(currentX_fromTip / L, n);
                const canvasX = centerX + halfLength - currentX_fromTip;
                const canvasY = centerY + currentY;
                this.ctx.lineTo(canvasX, canvasY);
            }
            
            this.ctx.closePath();
            
            // Check internal structure for drawing method
            if (this.noseCone.internalStructure === 'solid') {
                // Fill solid structure with material color
                this.ctx.fillStyle = resolvedColor;
                this.ctx.fill();
            } else {
                // Stroke hollow structure
                this.ctx.stroke();
            }
        }
        
        // İç yapı çizgileri — omuz ile aynı nötr gri-mavi
        this.ctx.strokeStyle = '#263238';
        this.ctx.lineWidth = 1;
        this.ctx.setLineDash([2, 2]);
        
        // Merkez çizgi (yatay) - verilen centerX'e göre simetrik
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY);
        this.ctx.lineTo(centerX + halfLength, centerY);
        this.ctx.stroke();
        
        // Yan çizgiler (yatay) - verilen centerX'e göre simetrik
        this.ctx.beginPath();
        this.ctx.moveTo(centerX, centerY - halfWidth/2);
        this.ctx.lineTo(centerX, centerY + halfWidth/2);
        this.ctx.stroke();
        
        this.ctx.setLineDash([]);
        
        // Surface finish visual feedback
        this.drawSurfaceFinish(centerX, centerY, halfWidth, halfLength);
    }

    private drawBodyTube(centerX: number, centerY: number, width: number, length: number, component: any, isLastTube: boolean = false): void {
        const halfWidth = width / 2;
        const halfLength = length / 2;
        
        // Duvar kalınlığını piksel cinsinden hesapla
        const baseWidth = 0.5; 
        const wallThicknessPx = baseWidth + (component.wallThickness / 10) * this.scale;
        
        // Eğer kalınlık çaptan büyükse, çizimi engelle
        if (wallThicknessPx >= halfWidth * 2) return;
        
        // Vurgulama kontrolü
        const isHighlighted = this.highlightedComponentId === 'bodyComponents' || this.highlightedComponentId === component.id.toString();
        
        const defaultColor = this.getBodyComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        
        // En sondaki tüp ise şeffaflık efekti uygula
        if (isLastTube) {
            this.ctx.strokeStyle = isHighlighted ? 'rgba(52, 152, 219, 0.5)' : this.hexToRgba(resolvedColor, 0.5);
        } else {
            this.ctx.strokeStyle = isHighlighted ? '#3498db' : resolvedColor;
        }
        this.ctx.lineWidth = isHighlighted ? wallThicknessPx * 1.5 : wallThicknessPx;
        
        // Body tube dikdörtgen şeklinde çizilir
        const drawingWidth = halfWidth - (wallThicknessPx / 2);
        
        // Dikdörtgen çizimi
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY - drawingWidth);
        this.ctx.lineTo(centerX + halfLength, centerY - drawingWidth);
        this.ctx.lineTo(centerX + halfLength, centerY + drawingWidth);
        this.ctx.lineTo(centerX - halfLength, centerY + drawingWidth);
        this.ctx.closePath();
        this.ctx.stroke();
        
        // İç yapı çizgileri (yatay) — nötr gri-mavi
        this.ctx.strokeStyle = '#263238';
        this.ctx.lineWidth = 1;
        this.ctx.setLineDash([2, 2]);
        
        // Merkez çizgi (yatay)
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY);
        this.ctx.lineTo(centerX + halfLength, centerY);
        this.ctx.stroke();
        
        // Yan çizgiler (dikey)
        this.ctx.beginPath();
        this.ctx.moveTo(centerX, centerY - halfWidth/2);
        this.ctx.lineTo(centerX, centerY + halfWidth/2);
        this.ctx.stroke();
        
        this.ctx.setLineDash([]);
        
        // Surface finish visual feedback
        this.drawBodyTubeSurfaceFinish(centerX, centerY, halfWidth, halfLength, component);
    }

    private drawTransition(centerX: number, centerY: number, fromWidth: number, toWidth: number, length: number, component: any): void {
        const halfLength = length / 2;
        const fromHalfWidth = fromWidth / 2;
        const toHalfWidth = toWidth / 2;
        
        // Duvar kalınlığını piksel cinsinden hesapla
        const baseWidth = 0.5;
        const wallThicknessPx = baseWidth + (component.wallThickness / 10) * this.scale;
        
        // Vurgulama kontrolü
        const isHighlighted = this.highlightedComponentId === 'bodyComponents' || this.highlightedComponentId === component.id.toString();
        
        const defaultColor = this.getBodyComponentDefaultColor(component);
        const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
        
        this.ctx.strokeStyle = isHighlighted ? '#3498db' : resolvedColor;
        this.ctx.lineWidth = isHighlighted ? wallThicknessPx * 1.5 : wallThicknessPx;
        
        // Transition yamuk şeklinde çizilir
        const fromDrawingWidth = fromHalfWidth - (wallThicknessPx / 2);
        const toDrawingWidth = toHalfWidth - (wallThicknessPx / 2);
        
        // Yamuk çizimi
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY - fromDrawingWidth);
        this.ctx.lineTo(centerX + halfLength, centerY - toDrawingWidth);
        this.ctx.lineTo(centerX + halfLength, centerY + toDrawingWidth);
        this.ctx.lineTo(centerX - halfLength, centerY + fromDrawingWidth);
        this.ctx.closePath();
        this.ctx.stroke();
        
        // İç yapı çizgileri — nötr gri-mavi
        this.ctx.strokeStyle = '#263238';
        this.ctx.lineWidth = 1;
        this.ctx.setLineDash([2, 2]);
        
        // Merkez çizgi (yamuk)
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY);
        this.ctx.lineTo(centerX + halfLength, centerY);
        this.ctx.stroke();
        
        // Yan çizgiler (dikey)
        this.ctx.beginPath();
        this.ctx.moveTo(centerX, centerY - Math.max(fromHalfWidth, toHalfWidth)/2);
        this.ctx.lineTo(centerX, centerY + Math.max(fromHalfWidth, toHalfWidth)/2);
        this.ctx.stroke();
        
        this.ctx.setLineDash([]);
        
        // Surface finish visual feedback
        this.drawTransitionSurfaceFinish(centerX, centerY, fromHalfWidth, toHalfWidth, halfLength, component);
    }

    private drawSurfaceFinish(centerX: number, centerY: number, halfWidth: number, halfLength: number): void {
        if (this.noseCone.finish === 'rough') {
            // Draw subtle vertical lines to represent rough surface
            this.ctx.strokeStyle = 'rgba(128, 128, 128, 0.3)';
            this.ctx.lineWidth = 0.5;
            this.ctx.setLineDash([1, 2]);
            
            const numLines = 8;
            for (let i = 0; i < numLines; i++) {
                const x = centerX - halfLength + (i / (numLines - 1)) * (halfLength * 2);
                this.ctx.beginPath();
                this.ctx.moveTo(x, centerY - halfWidth);
                this.ctx.lineTo(x, centerY + halfWidth);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        } else if (this.noseCone.finish === 'sanded') {
            // Draw subtle horizontal lines to represent sanded surface
            this.ctx.strokeStyle = 'rgba(160, 160, 160, 0.2)';
            this.ctx.lineWidth = 0.3;
            this.ctx.setLineDash([2, 3]);
            
            const numLines = 6;
            for (let i = 0; i < numLines; i++) {
                const y = centerY - halfWidth + (i / (numLines - 1)) * (halfWidth * 2);
                this.ctx.beginPath();
                this.ctx.moveTo(centerX - halfLength, y);
                this.ctx.lineTo(centerX + halfLength, y);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        }
        // Smooth finish doesn't need additional visual feedback
    }

    private drawBodyTubeSurfaceFinish(centerX: number, centerY: number, halfWidth: number, halfLength: number, component: any): void {
        if (component.finish === 'rough') {
            // Draw subtle vertical lines to represent rough surface
            this.ctx.strokeStyle = 'rgba(128, 128, 128, 0.3)';
            this.ctx.lineWidth = 0.5;
            this.ctx.setLineDash([1, 2]);
            
            const numLines = 8;
            for (let i = 0; i < numLines; i++) {
                const x = centerX - halfLength + (i / (numLines - 1)) * (halfLength * 2);
                this.ctx.beginPath();
                this.ctx.moveTo(x, centerY - halfWidth);
                this.ctx.lineTo(x, centerY + halfWidth);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        } else if (component.finish === 'sanded') {
            // Draw subtle horizontal lines to represent sanded surface
            this.ctx.strokeStyle = 'rgba(160, 160, 160, 0.2)';
            this.ctx.lineWidth = 0.3;
            this.ctx.setLineDash([2, 3]);
            
            const numLines = 6;
            for (let i = 0; i < numLines; i++) {
                const y = centerY - halfWidth + (i / (numLines - 1)) * (halfWidth * 2);
                this.ctx.beginPath();
                this.ctx.moveTo(centerX - halfLength, y);
                this.ctx.lineTo(centerX + halfLength, y);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        }
        // Smooth finish doesn't need additional visual feedback
    }

    private drawTransitionSurfaceFinish(centerX: number, centerY: number, fromHalfWidth: number, toHalfWidth: number, halfLength: number, component: any): void {
        if (component.finish === 'rough') {
            // Draw subtle vertical lines to represent rough surface
            this.ctx.strokeStyle = 'rgba(128, 128, 128, 0.3)';
            this.ctx.lineWidth = 0.5;
            this.ctx.setLineDash([1, 2]);
            
            const numLines = 8;
            for (let i = 0; i < numLines; i++) {
                const x = centerX - halfLength + (i / (numLines - 1)) * (halfLength * 2);
                const y1 = centerY - (fromHalfWidth + (toHalfWidth - fromHalfWidth) * (i / (numLines - 1)));
                const y2 = centerY + (fromHalfWidth + (toHalfWidth - fromHalfWidth) * (i / (numLines - 1)));
                this.ctx.beginPath();
                this.ctx.moveTo(x, y1);
                this.ctx.lineTo(x, y2);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        } else if (component.finish === 'sanded') {
            // Draw subtle horizontal lines to represent sanded surface
            this.ctx.strokeStyle = 'rgba(160, 160, 160, 0.2)';
            this.ctx.lineWidth = 0.3;
            this.ctx.setLineDash([2, 3]);
            
            const numLines = 6;
            for (let i = 0; i < numLines; i++) {
                const y = centerY - Math.max(fromHalfWidth, toHalfWidth) + (i / (numLines - 1)) * (Math.max(fromHalfWidth, toHalfWidth) * 2);
                this.ctx.beginPath();
                this.ctx.moveTo(centerX - halfLength, y);
                this.ctx.lineTo(centerX + halfLength, y);
                this.ctx.stroke();
            }
            
            this.ctx.setLineDash([]);
        }
        // Smooth finish doesn't need additional visual feedback
    }


    private drawShoulder(centerX: number, centerY: number, width: number, length: number): void {
        // 1. Kalınlığı ve dış yarıçapı hesapla
        // 0.5 piksellik bir taban ekleyerek minimum görünürlüğü sağla
        const baseWidth = 0.5;
        const shoulderThicknessPx = baseWidth + (this.noseCone.shoulderThickness / 10) * this.scale;
        
        const shoulderRadius = (this.noseCone.shoulderDiameter * this.scale) / 2;
        const halfLength = length / 2; // Eksik olan halfLength tanımı

        // Çizgi kalınlığının yarısı kadar içeri kaydırılmış çizim yarıçapını hesapla
        // Eğer kalınlık çaptan büyükse, çizimi engelle
        if (shoulderThicknessPx >= shoulderRadius * 2) return; 
        const drawingRadius = shoulderRadius - (shoulderThicknessPx / 2);

        // Vurgulama kontrolü (shoulder nose cone'un bir parçası olduğu için)
        const isHighlighted = this.highlightedComponentId === 'noseCone';

        // Shoulder verilen centerX'e göre simetrik çizim
        const shoulderStartX = centerX + halfLength;
        const shoulderEndX = centerX - halfLength;
        
        const noseColor = this.resolveComponentColor(this.noseCone.useDefaultColor, this.noseCone.customColor, this.getNoseConeDefaultColor());
        const strokeColor = isHighlighted ? '#3498db' : noseColor;
        // 2. Çizgi kalınlığını ayarla
        this.ctx.strokeStyle = strokeColor;
        this.ctx.lineWidth = isHighlighted ? shoulderThicknessPx * 1.5 : shoulderThicknessPx;
        
        // 3. Kaydırılmış yarıçap ile tek bir yol çiz
        this.ctx.beginPath();
        this.ctx.moveTo(shoulderStartX, centerY - drawingRadius);
        this.ctx.lineTo(shoulderEndX, centerY - drawingRadius);
        this.ctx.lineTo(shoulderEndX, centerY + drawingRadius);
        this.ctx.lineTo(shoulderStartX, centerY + drawingRadius);
        this.ctx.closePath();
        this.ctx.stroke();

        // İç yapı çizgilerini, ana çizimden etkilenmemesi için farklı bir kalınlıkla çiz
        this.ctx.strokeStyle = '#263238';
        this.ctx.lineWidth = 1; // Sabit bir değere ayarla
        this.ctx.setLineDash([2, 2]);
        this.ctx.beginPath();
        this.ctx.moveTo(shoulderStartX, centerY);
        this.ctx.lineTo(shoulderEndX, centerY);
        this.ctx.stroke();
        this.ctx.setLineDash([]);
    }

    private drawEngine(centerX: number, centerY: number, width: number, length: number): void {
        const halfWidth = width / 2;
        const halfLength = length / 2;
        
        // Vurgulama kontrolü
        const isHighlighted = this.highlightedComponentId === 'engine';
        
        const defaultColor = this.getEngineDefaultColor();
        const resolvedColor = this.resolveComponentColor(this.engine.useDefaultColor, this.engine.customColor, defaultColor);
        // Engine için renk ve kalınlık
        this.ctx.strokeStyle = isHighlighted ? '#3498db' : resolvedColor;
        this.ctx.lineWidth = isHighlighted ? 3 : 2;
        
        // Ana motor gövdesi (silindir)
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY - halfWidth);
        this.ctx.lineTo(centerX + halfLength, centerY - halfWidth);
        this.ctx.lineTo(centerX + halfLength, centerY + halfWidth);
        this.ctx.lineTo(centerX - halfLength, centerY + halfWidth);
        this.ctx.closePath();
        this.ctx.stroke();
        
        // Motor içi detayları
        this.ctx.strokeStyle = '#666';
        this.ctx.lineWidth = 1;
        this.ctx.setLineDash([1, 1]);
        this.ctx.beginPath();
        this.ctx.moveTo(centerX - halfLength, centerY);
        this.ctx.lineTo(centerX + halfLength, centerY);
        this.ctx.stroke();
        this.ctx.setLineDash([]);
    }

    private drawScaleLabels(centerX: number, centerY: number, width: number, length: number): void {
        // Dar / tipik telefon genişliği (dikey + yatay): canvas sağ altındaki ölçek ve bileşen metinlerini çizme
        if (typeof window !== 'undefined' && window.innerWidth <= 960) {
            return;
        }

        const infoLines: Array<{ text: string; font: string; color: string; spacing?: number }> = [];
        const margin = 20;
        const defaultSpacing = 16;
        const secondarySpacing = 14;

        // Tüm body components'lerin uzunluklarını topla
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);

        // Get unit system info for displaying values
        const unitInfo = this.getUnitSystemInfo();
        
        // Toplam uzunluk etiketi
        const totalLength = this.noseCone.length + bodyComponentsLength + (this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0);
        const scaleDisplay = `1:${(1 / this.scale).toFixed(2)}`;
        infoLines.push({
            text: `Ölçek: ${scaleDisplay}`,
            font: '12px Arial',
            color: '#666',
            spacing: defaultSpacing
        });

        // Maksimum genişlik etiketi
        const bodyComponentsMaxWidth = this.bodyComponents.reduce((max, component) => {
            if (component.type === 'bodyTube') {
                return Math.max(max, component.diameter);
            } else if (component.type === 'transition') {
                return Math.max(max, component.fromDiameter, component.toDiameter);
            }
            return max;
        }, 0);

        const maxWidth = Math.max(
            this.noseCone.diameter,
            bodyComponentsMaxWidth,
            this.noseCone.shoulderEnabled ? this.noseCone.shoulderDiameter : 0
        );

        // Convert max width from cm to current unit system
        const maxWidthInM = maxWidth / 100; // cm to m
        const convertedMaxWidth = this.convertLengthFromMKS(maxWidthInM);
        infoLines.push({
            text: `Maksimum Çap: ${this.formatNumberClean(convertedMaxWidth)} ${unitInfo.lengthSymbol}`,
            font: '12px Arial',
            color: '#666',
            spacing: defaultSpacing
        });

        // Convert total length from cm to current unit system
        const totalLengthInM = totalLength / 100; // cm to m
        const convertedTotalLength = this.convertLengthFromMKS(totalLengthInM);
        infoLines.push({
            text: `Toplam Uzunluk: ${this.formatNumberClean(convertedTotalLength)} ${unitInfo.lengthSymbol}`,
            font: '12px Arial',
            color: '#666',
            spacing: defaultSpacing
        });

        // Nose Cone etiketi - convert length from cm to current unit system
        const noseConeLengthInM = this.noseCone.length / 100; // cm to m
        const convertedNoseConeLength = this.convertLengthFromMKS(noseConeLengthInM);
        infoLines.push({
            text: `NOSE CONE: ${this.formatNumberClean(convertedNoseConeLength)}${unitInfo.lengthSymbol} (${this.noseCone.shape.toUpperCase()})`,
            font: '10px Arial',
            color: '#999',
            spacing: secondarySpacing
        });

        // Shoulder etiketi (eğer varsa) - convert length from cm to current unit system
        if (this.noseCone.shoulderEnabled) {
            const shoulderLengthInM = this.noseCone.shoulderLength / 100; // cm to m
            const convertedShoulderLength = this.convertLengthFromMKS(shoulderLengthInM);
            infoLines.push({
                text: `SHOULDER: ${this.formatNumberClean(convertedShoulderLength)}${unitInfo.lengthSymbol}`,
                font: '10px Arial',
                color: '#999',
                spacing: secondarySpacing
            });
        }

        // Body Components etiketleri - roketin ucundan kuyruğuna doğru numaralandırma
        this.bodyComponents.forEach((component, index) => {
            const componentType = component.type === 'bodyTube' ? 'GÖVDE' : 'GEÇİŞ';
            const componentNumber = this.bodyComponents.length - index;
            
            // Convert component dimensions from cm to current unit system
            const componentLengthInM = component.length / 100; // cm to m
            const convertedComponentLength = this.convertLengthFromMKS(componentLengthInM);
            
            let componentInfo: string;
            if (component.type === 'bodyTube') {
                const componentDiameterInM = component.diameter / 100; // cm to m
                const convertedComponentDiameter = this.convertLengthFromMKS(componentDiameterInM);
                componentInfo = `${this.formatNumberClean(convertedComponentLength)}${unitInfo.lengthSymbol} (Ø${this.formatNumberClean(convertedComponentDiameter)}${unitInfo.lengthSymbol})`;
            } else {
                const fromDiameterInM = component.fromDiameter / 100; // cm to m
                const toDiameterInM = component.toDiameter / 100; // cm to m
                const convertedFromDiameter = this.convertLengthFromMKS(fromDiameterInM);
                const convertedToDiameter = this.convertLengthFromMKS(toDiameterInM);
                componentInfo = `${this.formatNumberClean(convertedComponentLength)}${unitInfo.lengthSymbol} (Ø${this.formatNumberClean(convertedFromDiameter)}→${this.formatNumberClean(convertedToDiameter)}${unitInfo.lengthSymbol})`;
            }

            infoLines.push({
                text: `${componentType} #${componentNumber}: ${componentInfo}`,
                font: '10px Arial',
                color: '#999',
                spacing: secondarySpacing
            });
        });

        // Malzeme etiketleri
        infoLines.push({
            text: `NOSE: ${this.noseCone.material.toUpperCase()}`,
            font: '10px Arial',
            color: '#999',
            spacing: secondarySpacing
        });

        this.bodyComponents.forEach((component, index) => {
            const componentType = component.type === 'bodyTube' ? 'GÖVDE' : 'GEÇİŞ';
            const componentNumber = this.bodyComponents.length - index;

            infoLines.push({
                text: `${componentType} #${componentNumber}: ${component.material.toUpperCase()}`,
                font: '10px Arial',
                color: '#999',
                spacing: secondarySpacing
            });
        });

        this.ctx.textAlign = 'right';
        this.ctx.textBaseline = 'bottom';

        let currentY = this.rocketCanvasLogicalHeight - margin;
        const labelX = this.rocketCanvasLogicalWidth - margin;

        infoLines.forEach((line, index) => {
            this.ctx.font = line.font;
            this.ctx.fillStyle = line.color;

            // İlk satır mevcut Y konumunda, sonrakiler için önce satırı çiz sonra boşluk bırak
            this.ctx.fillText(line.text, labelX, currentY);
            const spacing = line.spacing ?? secondarySpacing;
            currentY -= spacing;
        });
    }
    resetRocket(): void {
        // Nose Cone'u varsayılan değerlere sıfırla
        this.noseCone.length = 25;
        this.noseCone.diameter = 10;
        this.noseCone.wallThickness = 2;
        this.noseCone.shape = 'conical';
        this.noseCone.tipRadius = 1;
        this.noseCone.material = 'plastic';
        this.noseCone.finish = 'smooth';
        this.noseCone.shoulderEnabled = false;
        this.noseCone.shoulderLength = 3;
        this.noseCone.shoulderDiameter = 9.5;
        this.noseCone.shoulderThickness = 2;
        this.noseCone.aerodynamic = false;
        this.noseCone.internalStructure = 'hollow';
        this.noseCone.notes = '';
        this.noseCone.useDefaultColor = true;
        this.noseCone.customColor = this.getNoseConeDefaultColor();
        
        // Body Components'leri varsayılan değerlere sıfırla
        this.bodyComponents = [
            {
                type: 'bodyTube',
                id: Date.now(),
                length: 30,
                diameter: 10,
                wallThickness: 2,
                material: 'plastic',
                finish: 'smooth',
                x: 0,
                y: 0,
                useDefaultColor: true,
                customColor: this.getStructuralMaterialColor('plastic')
            }
        ];
        
        const resetFin = this.createDefaultFin(this.finSetDefaultName(1), { parentBodyId: this.bodyComponents[0].id });
        this.finsList = [resetFin];
        this.fins = resetFin;
        this.activeFinIndex = 0;

        // Internal components'leri temizle
        this.internalComponents = [];

        // Motoru varsayılan değerlere sıfırla
        const parentBodyId = this.bodyComponents.length > 0 ? this.bodyComponents[0].id : null;
        this.engine = {
            type: 'engine',
            length: 70, // mm cinsinden
            diameter: 18, // mm cinsinden
            totalWeight: 16.2,
            propellantWeight: 3.1,
            thrust: 4.8,
            burnTime: 0.66,
            delay: 3,
            x: 0,
            y: 0,
            useDefaultColor: true,
            parentBodyId: parentBodyId,
            customColor: this.getEngineDefaultColor(),
            notes: '',
            manufacturer: undefined,
            designation: undefined,
            maxThrust: undefined,
            totalImpulse: undefined,
            itkiEgrisi: undefined,
            motorCenterOffsetTowardNoseCm: 0
        };

        this.syncComponentsArray();
        
        // Zoom ve pan değerlerini sıfırla
        this.scale = 3;
        this.originX = this.rocketCanvasLogicalWidth / 2;
        this.originY = this.rocketCanvasLogicalHeight / 2;
        
        // UI'yi güncelle
        document.getElementById('noseConeLength').value = 25;
        document.getElementById('noseConeDiameter').value = 10;
        document.getElementById('noseConeWallThickness').value = 2;
        document.getElementById('noseConeShape').value = 'conical';
        document.getElementById('noseConeTipRadius').value = 1;
        document.getElementById('noseConeMaterial').value = 'plastic';
        document.getElementById('noseConeFinish').value = 'smooth';
        document.getElementById('noseConeShoulderEnabled').checked = false;
        document.getElementById('shoulderControls').style.display = 'none';
        document.getElementById('noseConeShoulderLength').value = 3;
        document.getElementById('noseConeShoulderDiameter').value = 9.5;
        document.getElementById('noseConeShoulderThickness').value = 2;
        document.getElementById('noseConeAerodynamic').checked = false;
        document.getElementById('noseConeInternalStructure').value = 'hollow';
        const resetNoseNotes = document.getElementById('noseConeNotes') as HTMLTextAreaElement | null;
        if (resetNoseNotes) {
            resetNoseNotes.value = '';
        }
        
        // Motor modalındaki select elementlerini sıfırla
        const engineManufacturer = document.getElementById('engineManufacturer') as HTMLSelectElement;
        if (engineManufacturer) {
            engineManufacturer.value = '';
        }
        const engineSelect = document.getElementById('engineSelect') as HTMLSelectElement;
        if (engineSelect) {
            engineSelect.value = '';
        }
        const engineNameSearch = document.getElementById('engineNameSearch') as HTMLInputElement;
        if (engineNameSearch) {
            engineNameSearch.value = '';
        }
        
        // Motor input alanlarını güncelle ve readonly durumunu kaldır
        this.updateAllEngineFormControls();
        const engineInputs = document.querySelectorAll('#engineModal input[type="number"]') as NodeListOf<HTMLInputElement>;
        engineInputs.forEach(input => {
            input.removeAttribute('readonly');
        });
        
        // Tüm bileşen durumlarını "Yapılandır" olarak sıfırla
        this.updateComponentStatus('noseConeBox', 'noseConeStatus', false);
        this.updateComponentStatus('bodyComponentsBox', 'bodyComponentsStatus', false);
        this.updateComponentStatus('internalComponentsBox', 'internalComponentsStatus', false);
        this.updateComponentStatus('finsBox', 'finsStatus', false);
        this.updateComponentStatus('engineBox', 'engineStatus', false);
        
        this.updateRocketInfo();
        this.updateNoseConeProperties();
        this.updateAllBodyComponents();
        this.updateFinsProperties();
        this.updateEngineProperties();
        this.updateTotalRocketProperties();
        this.renderBodyComponents();
        this.renderComponentList();
        this.refreshFinSelector();
        this.updateFinsUI();
        this.ensureDefaultColors();
        this.updateComponentTree();
        this.draw();
    }

    // Fin çizim fonksiyonu
    private drawFins(part: string): void { // 'part' argümanı eklendi: 'front' veya 'back' olabilir
        if (!this.finsList || this.finsList.length === 0) {
            return;
        }

        this.finsList.forEach(fin => this.drawFinSet(fin, part));
    }

    private drawFinSet(fin: Fins, part: string): void {
        const bodyComponentsLength = this.bodyComponents.reduce((total, c) => total + c.length, 0);
        const shoulderLength = this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0;

        let finsParent = this.bodyComponents.find(body => body.id === fin.parentBodyId) || null;
        if (!finsParent && this.bodyComponents.length > 0) {
            finsParent = this.bodyComponents[0];
        }
        if (finsParent && fin.parentBodyId !== finsParent.id) {
            fin.parentBodyId = finsParent.id;
        }

        const rocketStartX = this.originX - (bodyComponentsLength * this.scale);
        const shoulderOffset = shoulderLength * this.scale;
        const baseStartX = rocketStartX - shoulderOffset;

        let parentStartX = baseStartX;
        if (finsParent) {
            const parentIndex = this.bodyComponents.findIndex(body => body.id === finsParent.id);
            for (let i = 0; i < parentIndex; i++) {
                parentStartX += this.bodyComponents[i].length * this.scale;
            }
        }

        const attachComponent = finsParent || this.bodyComponents[0];
        const attachDiameter = attachComponent
            ? (attachComponent.type === 'bodyTube' ? attachComponent.diameter : attachComponent.toDiameter)
            : this.noseCone.diameter;
        const attachRadius = (attachDiameter / 2) * this.scale;

        const finStartX = parentStartX + (fin.positionOffset * this.scale);

        const isHighlighted = this.highlightedComponentId === 'fins' || this.highlightedComponentId === fin.id;

        const defaultColor = this.getFinDefaultColor(fin);
        const resolvedColor = this.resolveComponentColor(fin.useDefaultColor, fin.customColor, defaultColor);
        const baseColor = isHighlighted ? '#3498db' : resolvedColor;

        const finAngles = [];
        for (let i = 0; i < fin.count; i++) {
            let angle;
            if (fin.count === 1) {
                angle = -Math.PI / 2;
            } else if (fin.count === 2) {
                angle = (i === 0) ? Math.PI / 2 : -Math.PI / 2;
            } else {
                angle = (i / fin.count) * 2 * Math.PI;
            }
            finAngles.push({ index: i, angle });
        }

        finAngles.sort((a, b) => Math.sin(a.angle) - Math.sin(b.angle));

        finAngles.forEach(({ angle }) => {
            const sinAngle = Math.sin(angle);
            const cosAngle = Math.cos(angle);

            if (part === 'back' && sinAngle > 0) return;
            if (part === 'front' && sinAngle < 0) return;

            const shadowFactor = 0.3 + 0.7 * Math.abs(cosAngle);
            const shadowedColor = isHighlighted ? baseColor : this.adjustColorBrightness(baseColor, shadowFactor);

            if (fin.type === 'trapezoidal') {
                this.drawTrapezoidalFin(fin, finStartX, attachRadius, sinAngle, shadowedColor, isHighlighted);
            } else if (fin.type === 'elliptical') {
                this.drawEllipticalFin(fin, finStartX, attachRadius, sinAngle, shadowedColor, isHighlighted);
            } else if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                this.drawCustomFin(fin, finStartX, attachRadius, sinAngle, shadowedColor, isHighlighted);
            } else {
                this.drawTrapezoidalFin(fin, finStartX, attachRadius, sinAngle, shadowedColor, isHighlighted);
            }
        });
    }

    // Trapezoidal fin çizim fonksiyonu
    private drawTrapezoidalFin(fin: Fins, finStartX: number, attachRadius: number, sinAngle: number, shadowedColor: string, isHighlighted: boolean): void {
        const h = fin.height * this.scale;
        const rc = fin.rootChord * this.scale;
        const tc = fin.tipChord * this.scale;
        const sl = fin.sweepLength * this.scale;

        const rootY = this.originY + attachRadius * sinAngle;
        const tipY = this.originY + (attachRadius + h) * sinAngle;

        const p1x = finStartX;
        const p2x = finStartX + rc;
        const p3x = finStartX + rc - sl;
        const p4x = finStartX + rc - sl - tc;

        this.ctx.fillStyle = shadowedColor;
        this.ctx.beginPath();
        this.ctx.moveTo(p1x, rootY);
        this.ctx.lineTo(p2x, rootY);
        this.ctx.lineTo(p3x, tipY);
        this.ctx.lineTo(p4x, tipY);
        this.ctx.closePath();
        this.ctx.fill();

        if (isHighlighted) {
            this.ctx.strokeStyle = '#3498db';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        }
    }

    // Elliptical fin çizim fonksiyonu
    private drawEllipticalFin(fin: Fins, finStartX: number, attachRadius: number, sinAngle: number, shadowedColor: string, isHighlighted: boolean): void {
        const h = fin.height * this.scale;
        const rc = fin.rootChord * this.scale;
        const sl = fin.sweepLength * this.scale;

        const rootY = this.originY + attachRadius * sinAngle;
        const tipY = this.originY + (attachRadius + h) * sinAngle;

        const p1x = finStartX;
        const p2x = finStartX + rc;
        const tipX = finStartX + rc - sl;

        this.ctx.fillStyle = shadowedColor;
        this.ctx.beginPath();
        this.ctx.moveTo(p1x, rootY);
        this.ctx.lineTo(p2x, rootY);
        this.ctx.quadraticCurveTo(tipX, tipY, p1x, rootY);
        this.ctx.closePath();
        this.ctx.fill();

        if (isHighlighted) {
            this.ctx.strokeStyle = '#3498db';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        }
    }

    // Özel fin çizim fonksiyonu
    private drawCustomFin(fin: Fins, finStartX: number, attachRadius: number, sinAngle: number, shadowedColor: string, isHighlighted: boolean): void {
        const h = fin.height * this.scale;
        const rc = fin.rootChord * this.scale;
        const sl = fin.sweepLength * this.scale;

        const rootY = this.originY + attachRadius * sinAngle;
        const tipY = this.originY + (attachRadius + h) * sinAngle;

        this.ctx.fillStyle = shadowedColor;
        this.ctx.beginPath();

        fin.customPoints.forEach((point, index) => {
            const y_ratio = 1 - point.y;
            const canvasX = finStartX + (point.x * rc) - (y_ratio * sl);
            const canvasY = rootY + (tipY - rootY) * y_ratio;

            if (index === 0) {
                this.ctx.moveTo(canvasX, canvasY);
            } else {
                this.ctx.lineTo(canvasX, canvasY);
            }
        });

        this.ctx.closePath();
        this.ctx.fill();

        if (isHighlighted) {
            this.ctx.strokeStyle = '#3498db';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        }
    }

    // Renk parlaklığını ayarlamak için yardımcı fonksiyon
    private adjustColorBrightness(color: string, factor: number): string {
        // Hex rengi RGB'ye çevir
        const hex = color.replace('#', '');
        const r = parseInt(hex.substr(0, 2), 16);
        const g = parseInt(hex.substr(2, 2), 16);
        const b = parseInt(hex.substr(4, 2), 16);
        
        // Parlaklığı ayarla
        const newR = Math.round(r * factor);
        const newG = Math.round(g * factor);
        const newB = Math.round(b * factor);
        
        // RGB'yi hex'e çevir
        return `#${newR.toString(16).padStart(2, '0')}${newG.toString(16).padStart(2, '0')}${newB.toString(16).padStart(2, '0')}`;
    }

    private sanitizeHexColor(value?: string | null): string | null {
        if (!value) {
            return null;
        }
        let normalized = value.trim();
        if (!normalized) {
            return null;
        }
        if (!normalized.startsWith('#')) {
            normalized = `#${normalized}`;
        }
        if (/^#([0-9a-fA-F]{6})$/.test(normalized)) {
            return normalized.toUpperCase();
        }
        return null;
    }

    /**
     * JSON içe aktarımda useDefaultColor bazen string ("false") gelir; JS'te truthy olduğu için
     * özel renk yanlışlıkla yok sayılıp malzeme varsayılanına (ör. fiberglas yeşili) düşebilirdi.
     */
    private normalizeUseDefaultColorFlag(
        useDefaultColor: boolean | undefined | string | number | null
    ): boolean {
        if (useDefaultColor === undefined || useDefaultColor === null) {
            return true;
        }
        if (typeof useDefaultColor === 'string') {
            const s = useDefaultColor.trim().toLowerCase();
            if (s === 'false' || s === '0' || s === 'no') {
                return false;
            }
            if (s === 'true' || s === '1' || s === 'yes') {
                return true;
            }
            return true;
        }
        if (typeof useDefaultColor === 'number') {
            return useDefaultColor !== 0;
        }
        return !!useDefaultColor;
    }

    private resolveComponentColor(
        useDefaultColor: boolean | undefined | string | number | null,
        customColor: string | undefined,
        defaultColor: string
    ): string {
        if (this.normalizeUseDefaultColorFlag(useDefaultColor)) {
            return defaultColor;
        }
        return this.sanitizeHexColor(customColor) || defaultColor;
    }

    private hexToRgba(color: string, alpha: number): string {
        const sanitized = this.sanitizeHexColor(color) || '#000000';
        const r = parseInt(sanitized.substr(1, 2), 16);
        const g = parseInt(sanitized.substr(3, 2), 16);
        const b = parseInt(sanitized.substr(5, 2), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    private getStructuralMaterialColor(material: string): string {
        const materialColors: Record<string, string> = {
            'plastic': '#2980B9',
            'aluminum': '#607D8B',
            'carbon': '#424242',
            'fiberglass': '#5C6BC0',
            'wood': '#8D6E63',
            'foam': '#FFC107',
            'composite': '#9C27B0',
            'cardboard': '#A1887F'
        };
        return materialColors[material] || '#2980B9';
    }

    private getNoseConeDefaultColor(): string {
        return this.getStructuralMaterialColor(this.noseCone?.material || 'plastic');
    }

    private getBodyComponentDefaultColor(component: BodyComponent): string {
        return this.getStructuralMaterialColor(component.material);
    }

    private getFinDefaultColor(fin: Fins): string {
        const materialColors: Record<string, string> = {
            'plastic': '#3498db',
            'aluminum': '#9E9E9E',
            'carbon': '#333333',
            'fiberglass': '#7986CB',
            'wood': '#795548'
        };
        return materialColors[fin.material] || '#3498db';
    }

    private getEngineDefaultColor(): string {
        return '#424242';
    }

    private getInternalComponentDefaultColor(component: any): string {
        switch (component.type) {
            case 'innerTube':
                return '#8B4513';
            case 'bulkhead':
                return '#A1887F';
            case 'engineBlock':
                return '#6D4C41';
            case 'parachute':
                return '#FF0000';
            case 'shockCord':
                return '#F39C12';
            case 'massComponent':
                return '#78909C';
            case 'avionicsPart':
                return '#2980B9';
            default:
                return '#607D8B';
        }
    }

    private updateColorInputsState(wrapper: Element | null, colorValue: string, disabled: boolean): void {
        if (!wrapper) {
            return;
        }
        const colorControl = wrapper as HTMLElement;
        colorControl.classList.toggle('color-control--disabled', disabled);
        const hexInput = wrapper.querySelector('.color-hex-input') as HTMLInputElement | null;
        const pickerInput = wrapper.querySelector('.color-picker-input') as HTMLInputElement | null;
        if (hexInput) {
            hexInput.value = colorValue;
            hexInput.disabled = disabled;
        }
        if (pickerInput) {
            pickerInput.value = colorValue;
            pickerInput.disabled = disabled;
        }
    }

    private ensureDefaultColors(): void {
        if (this.noseCone) {
            this.noseCone.useDefaultColor = this.normalizeUseDefaultColorFlag(this.noseCone.useDefaultColor);
            this.noseCone.customColor = this.noseCone.customColor || this.getNoseConeDefaultColor();
        }

        this.bodyComponents.forEach(component => {
            component.useDefaultColor = this.normalizeUseDefaultColorFlag(component.useDefaultColor);
            component.customColor = component.customColor || this.getBodyComponentDefaultColor(component);
        });

        this.finsList.forEach(fin => {
            fin.useDefaultColor = this.normalizeUseDefaultColorFlag(fin.useDefaultColor);
            fin.customColor = fin.customColor || this.getFinDefaultColor(fin);
        });

        if (this.engine) {
            this.engine.useDefaultColor = this.normalizeUseDefaultColorFlag(this.engine.useDefaultColor);
            this.engine.customColor = this.engine.customColor || this.getEngineDefaultColor();
        }

        this.internalComponents.forEach(component => {
            component.useDefaultColor = this.normalizeUseDefaultColorFlag(component.useDefaultColor);
            component.customColor = component.customColor || this.getInternalComponentDefaultColor(component);
        });
    }

    // Özel fin çizim modal'ını aç
    openFinDrawer(): void {
        const finModal = document.getElementById('finModal');
        if (finModal) {
            this.openFinOverlay(finModal);
        }
        
        // Make modal draggable
        const modalContent = finModal?.querySelector('.fin-modal-content') as HTMLElement;
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
        
        // Canvas'ı temizle ve yeniden oluştur (tüm event listener'ları kaldırmak için)
        const oldCanvas = document.getElementById('finDrawerCanvas') as HTMLCanvasElement;
        const parent = oldCanvas?.parentNode;
        
        if (parent && oldCanvas) {
            const newCanvas = document.createElement('canvas');
            newCanvas.id = 'finDrawerCanvas';
            newCanvas.width = oldCanvas.width || 500;
            newCanvas.height = oldCanvas.height || 400;
            parent.replaceChild(newCanvas, oldCanvas);
        }
        
        // Modal içindeki canvas'ı başlat
        const canvas = document.getElementById('finDrawerCanvas') as HTMLCanvasElement;
        
        // Kaydedilmiş noktaları yükle veya varsayılan noktaları kullan
        let initialPoints;
        if (this.fins.customPoints && this.fins.customPoints.length > 0) {
            // Kaydedilmiş noktaları yükle (customPoints array'den {x, y} objelerine dönüştür)
            initialPoints = this.fins.customPoints.map((point: any) => {
                if (Array.isArray(point)) {
                    return { x: point[0], y: point[1] };
                } else {
                    return { x: point.x, y: point.y };
                }
            });
        } else {
            // Varsayılan trapezoid noktaları (normalize edilmiş)
            initialPoints = [
                { x: 0.1, y: 1.0 }, { x: 0.9, y: 1.0 }, 
                { x: 0.7, y: 0.2 }, { x: 0.2, y: 0.2 }
            ];
        }
        
        this.finDrawer = {
            canvas: canvas,
            ctx: canvas.getContext('2d'),
            points: initialPoints,
            draggingPoint: null,
            isDragging: false,
            lastMouseX: 0,
            lastMouseY: 0,
            minScale: 50,
            maxScale: 1000
        };
        
        // İyileştirilmiş başlangıç değerleri - fini ortala
        // 1. Scale değerini ayarla (kanvasa sığacak gibi)
        // Canvas'ın en küçük kenarından biraz boşluk bırakarak ölçeği belirle.
        this.finDrawer.scale = Math.min(canvas.width, canvas.height) * 0.8;
        
        // 2. Dünya koordinat sisteminin merkezini (0.5, 0.5) kanvasın merkezine hizala.
        const worldCenterX = 0.5;
        const worldCenterY = 0.5;
        
        this.finDrawer.originX = (canvas.width / 2) - (worldCenterX * this.finDrawer.scale);
        this.finDrawer.originY = (canvas.height / 2) - (worldCenterY * this.finDrawer.scale);
        
        // Tüm event listener'ları tek bir yerde birleştir
        this.setupFinCanvasInteractions();
        
        this.drawFinShapeOnModal();
    }
    

    closeFinDrawer(): void {
        document.getElementById('finModal').style.display = 'none';
        this.updatePageScrollLock();
    }

    // Koordinat tablosunu oluştur
    private renderFinCoordinatesTable(): void {
        const container = document.getElementById('fin-coordinates-table');
        if (!container) return;

        // 1. Tablo başlıklarını düzelt
        let tableHTML = `
            <table style="width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; min-width: 280px;">
                <thead>
                    <tr>
                        <th style="width: 35%; min-width: 80px; text-align: left; padding: 8px 10px; background-color: var(--bg-secondary); font-weight: 600; color: var(--text-primary); border-bottom: 2px solid var(--border-color); font-size: 0.75rem;">Nokta</th>
                        <th style="width: 32.5%; min-width: 80px; text-align: center; padding: 8px 8px; background-color: var(--bg-secondary); font-weight: 600; color: var(--text-primary); border-bottom: 2px solid var(--border-color); font-size: 0.75rem;">X Koordinatı</th>
                        <th style="width: 32.5%; min-width: 80px; text-align: right; padding: 8px 10px; background-color: var(--bg-secondary); font-weight: 600; color: var(--text-primary); border-bottom: 2px solid var(--border-color); font-size: 0.75rem;">Y Koordinatı</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.finDrawer.points.forEach((p, index) => {
            const intuitiveY = 1.0 - p.y;
            tableHTML += `
                <tr style="background-color: ${index % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-input)'}; transition: none;" onmouseover="this.style.backgroundColor='var(--bg-secondary)'" onmouseout="this.style.backgroundColor='${index % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-input)'}'">
                    <td style="width: 35%; min-width: 80px; text-align: left; padding: 8px 10px; font-weight: 600; color: var(--text-primary); background-color: var(--bg-secondary); border-right: 1px solid var(--border-color); border-bottom: 1px solid var(--border-color); font-size: 0.75rem;">Nokta ${index + 1}</td>
                    <td style="width: 32.5%; min-width: 80px; text-align: center; padding: 8px 8px; font-family: 'Courier New', monospace; font-weight: 500; color: var(--text-secondary); border-bottom: 1px solid var(--border-color); font-size: 0.75rem;">${p.x.toFixed(3)}</td>
                    <td style="width: 32.5%; min-width: 80px; text-align: right; padding: 8px 10px; font-family: 'Courier New', monospace; font-weight: 500; color: var(--text-secondary); border-bottom: 1px solid var(--border-color); font-size: 0.75rem;">${intuitiveY.toFixed(3)}</td>
                </tr>
            `;
        });

        tableHTML += '</tbody></table>';
        container.innerHTML = tableHTML;
    }

    // Özel malzeme modal fonksiyonları
    openCustomMaterialModal(triggerSelectId: string): void {
        this.currentMaterialTrigger = triggerSelectId;
        this.openFinOverlay(document.getElementById('customMaterialModal'));
        document.getElementById('customMaterialName').value = '';
        document.getElementById('customMaterialDensity').value = '';
        document.getElementById('customMaterialYieldStrength').value = '';
        document.getElementById('customMaterialTensileStrength').value = '';
        document.getElementById('customMaterialCompressiveStrength').value = '';
        document.getElementById('customMaterialYoungModulus').value = '';
        document.getElementById('customMaterialShearModulus').value = '';
        document.getElementById('customMaterialPoissonRatio').value = '';
    }

    closeCustomMaterialModal(): void {
        document.getElementById('customMaterialModal').style.display = 'none';
        this.updatePageScrollLock();
        // Trigger select'i önceki değerine geri döndür
        if (this.currentMaterialTrigger) {
            const triggerSelect = document.getElementById(this.currentMaterialTrigger);
            if (triggerSelect) {
                triggerSelect.selectedIndex = 0; // İlk seçeneği seç
            }
        }
    }

    saveCustomMaterial(): void {
        const name = document.getElementById('customMaterialName').value.trim();
        const density = this.parseNumericInput(document.getElementById('customMaterialDensity').value);
        const yieldStrength = this.parseNumericInput(document.getElementById('customMaterialYieldStrength').value);
        const tensileStrength = this.parseNumericInput(document.getElementById('customMaterialTensileStrength').value);
        const compressiveStrength = this.parseNumericInput(document.getElementById('customMaterialCompressiveStrength').value);
        const youngModulus = this.parseNumericInput(document.getElementById('customMaterialYoungModulus').value);
        const shearModulus = this.parseNumericInput(document.getElementById('customMaterialShearModulus').value);
        const poissonRatio = this.parseNumericInput(document.getElementById('customMaterialPoissonRatio').value);

        // Validasyon
        if (!name) {
            this.showAlert('Lütfen malzeme adını girin.', 'warning');
            return;
        }
        if (!density || density <= 0) {
            this.showAlert('Lütfen geçerli bir yoğunluk değeri girin.', 'warning');
            return;
        }

        // Poisson ratio validasyonu (0 ile 0.5 arasında olmalı)
        if (poissonRatio !== null && (poissonRatio < 0 || poissonRatio > 0.5)) {
            this.showAlert('Poisson Oranı 0 ile 0.5 arasında olmalıdır.', 'warning');
            return;
        }

        // Özel malzemeyi kaydet
        const material: CustomMaterial = {
            name: name,
            density: density
        };

        // Opsiyonel mukavemet özelliklerini ekle
        if (yieldStrength !== null && yieldStrength > 0) {
            material.yieldStrength = yieldStrength;
        }
        if (tensileStrength !== null && tensileStrength > 0) {
            material.tensileStrength = tensileStrength;
        }
        if (compressiveStrength !== null && compressiveStrength > 0) {
            material.compressiveStrength = compressiveStrength;
        }
        if (youngModulus !== null && youngModulus > 0) {
            material.youngModulus = youngModulus;
        }
        if (shearModulus !== null && shearModulus > 0) {
            material.shearModulus = shearModulus;
        }
        if (poissonRatio !== null && poissonRatio >= 0 && poissonRatio <= 0.5) {
            material.poissonRatio = poissonRatio;
        }

        this.customMaterials[name] = material;

        // Tüm malzeme dropdown'larına yeni malzemeyi ekle
        this.addCustomMaterialToAllSelects(name);

        // Trigger select'i yeni malzemeye ayarla
        if (this.currentMaterialTrigger) {
            const triggerSelect = document.getElementById(this.currentMaterialTrigger);
            if (triggerSelect) {
                triggerSelect.value = name;
                // İlgili bileşenin özelliklerini güncelle
                if (this.currentMaterialTrigger === 'noseConeMaterial') {
                    this.noseCone.material = name;
                    this.updateNoseConeProperties();
                } else if (this.currentMaterialTrigger === 'bodyTubeMaterial') {
                    // Body tube için seçili component'i bul
                    const selectedComponent = this.bodyComponents.find(c => c.selected);
                    if (selectedComponent) {
                        selectedComponent.material = name;
                        this.updateBodyComponentProperties(selectedComponent);
                    }
                } else if (this.currentMaterialTrigger === 'finMaterial') {
                    this.fins.material = name;
                    this.updateFinsProperties();
                } else if (this.currentMaterialTrigger === 'innerTubeModalMaterial') {
                    if (this.editingInternalComponentId) {
                        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
                        if (component && component.type === 'innerTube') {
                            component.material = name;
                            this.updateTotalRocketProperties();
                        }
                    }
                } else if (this.currentMaterialTrigger === 'bulkheadModalMaterial') {
                    if (this.editingInternalComponentId) {
                        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
                        if (component && component.type === 'bulkhead') {
                            component.material = name;
                            this.updateTotalRocketProperties();
                        }
                    }
                } else if (this.currentMaterialTrigger === 'engineBlockModalMaterial') {
                    if (this.editingInternalComponentId) {
                        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
                        if (component && component.type === 'engineBlock') {
                            component.material = name;
                            this.updateTotalRocketProperties();
                        }
                    }
                } else if (this.currentMaterialTrigger.startsWith('material-')) {
                    const componentId = this.currentMaterialTrigger.replace('material-', '');
                    const component = this.bodyComponents.find(c => c.id == componentId);
                    if (component) {
                        component.material = name;
                        this.updateBodyComponentProperties(component);
                    }
                }
            }
        }

        this.closeCustomMaterialModal();
        // Sync materials to ensure all selects have the new material
        this.syncMaterialsFromBodyTube();
        this.draw();
    }

    private addCustomMaterialToAllSelects(materialName: string): void {
        // Nose cone material select'ine ekle
        const noseConeSelect = document.getElementById('noseConeMaterial');
        if (noseConeSelect && !this.hasOption(noseConeSelect, materialName)) {
            const customOption = noseConeSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            noseConeSelect.insertBefore(newOption, customOption);
        }

        // Body tube material select'ine ekle
        const bodyTubeSelect = document.getElementById('bodyTubeMaterial');
        if (bodyTubeSelect && !this.hasOption(bodyTubeSelect, materialName)) {
            const customOption = bodyTubeSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            bodyTubeSelect.insertBefore(newOption, customOption);
        }

        // Fin material select'ine ekle
        const finSelect = document.getElementById('finMaterial');
        if (finSelect && !this.hasOption(finSelect, materialName)) {
            const customOption = finSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            finSelect.insertBefore(newOption, customOption);
        }

        // Inner tube material select'ine ekle
        const innerTubeSelect = document.getElementById('innerTubeModalMaterial');
        if (innerTubeSelect && !this.hasOption(innerTubeSelect, materialName)) {
            const customOption = innerTubeSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            innerTubeSelect.insertBefore(newOption, customOption);
        }

        // Bulkhead material select'ine ekle
        const bulkheadSelect = document.getElementById('bulkheadModalMaterial');
        if (bulkheadSelect && !this.hasOption(bulkheadSelect, materialName)) {
            const customOption = bulkheadSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            bulkheadSelect.insertBefore(newOption, customOption);
        }

        // Engine block material select'ine ekle
        const engineBlockSelect = document.getElementById('engineBlockModalMaterial');
        if (engineBlockSelect && !this.hasOption(engineBlockSelect, materialName)) {
            const customOption = engineBlockSelect.querySelector('option[value="custom"]');
            const newOption = document.createElement('option');
            newOption.value = materialName;
            newOption.textContent = materialName;
            engineBlockSelect.insertBefore(newOption, customOption);
        }

        // Tüm body component material select'lerine ekle
        this.bodyComponents.forEach(component => {
            const materialSelect = document.getElementById(`material-${component.id}`);
            if (materialSelect && !this.hasOption(materialSelect, materialName)) {
                const customOption = materialSelect.querySelector('option[value="custom"]');
                const newOption = document.createElement('option');
                newOption.value = materialName;
                newOption.textContent = materialName;
                materialSelect.insertBefore(newOption, customOption);
            }
        });
    }

    private hasOption(selectElement: HTMLSelectElement, value: string): boolean {
        return Array.from(selectElement.options).some(option => option.value === value);
    }

    // Sync materials from bodyTubeMaterial to inner tube, bulkhead, and engine block selects
    private syncMaterialsFromBodyTube(): void {
        const bodyTubeSelect = document.getElementById('bodyTubeMaterial') as HTMLSelectElement;
        if (!bodyTubeSelect) return;

        const targetSelects = [
            'innerTubeModalMaterial',
            'bulkheadModalMaterial',
            'engineBlockModalMaterial'
        ];

        // Get all options from bodyTubeMaterial (excluding the "custom" option itself)
        const bodyTubeOptions = Array.from(bodyTubeSelect.options).filter(opt => opt.value !== 'custom');
        
        targetSelects.forEach(selectId => {
            const targetSelect = document.getElementById(selectId) as HTMLSelectElement;
            if (!targetSelect) return;

            // Store the current selected value
            const currentValue = targetSelect.value;

            // Clear all options except keep the structure
            const customOption = targetSelect.querySelector('option[value="custom"]');
            targetSelect.innerHTML = '';

            // Add all materials from bodyTubeMaterial
            bodyTubeOptions.forEach(opt => {
                const newOption = document.createElement('option');
                newOption.value = opt.value;
                newOption.textContent = opt.textContent;
                targetSelect.appendChild(newOption);
            });

            // Add the "custom" option at the end
            if (customOption) {
                const newCustomOption = document.createElement('option');
                newCustomOption.value = 'custom';
                newCustomOption.textContent = 'Kendi Malzemeni Ekle...';
                targetSelect.appendChild(newCustomOption);
            }

            // Restore the selected value if it still exists
            if (currentValue && this.hasOption(targetSelect, currentValue)) {
                targetSelect.value = currentValue;
            } else if (targetSelect.options.length > 0) {
                // If the previous value doesn't exist, select the first option
                targetSelect.selectedIndex = 0;
            }
        });
    }


    // Fin canvas için ölçek çizimi (ana canvas mantığına göre)
    private drawFinRulers(): void {
        const { canvas, ctx } = this.finDrawer;
        const rulerSize = 30;
        
        // Fin boyutlarını al (cm cinsinden)
        const rootChord = this.fins.rootChord || 12; // cm
        const height = this.fins.height || 8; // cm
        
        // Sol cetvel (dikey)
        ctx.fillStyle = '#f0f0f0';
        ctx.fillRect(0, 0, rulerSize, canvas.height);
        
        // Üst cetvel (yatay)
        ctx.fillRect(0, 0, canvas.width, rulerSize);
        
        // Cetvel çizgileri
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        
        // Sol cetvel çizgileri
        ctx.beginPath();
        ctx.moveTo(rulerSize, 0);
        ctx.lineTo(rulerSize, canvas.height);
        ctx.stroke();
        
        // Üst cetvel çizgileri
        ctx.beginPath();
        ctx.moveTo(0, rulerSize);
        ctx.lineTo(canvas.width, rulerSize);
        ctx.stroke();
        
        // Dinamik ölçek hesaplama - ana canvas ile aynı mantık (cm cinsinden)
        // Normalize koordinatları cm'ye çevirmek için fin boyutlarını kullan
        // X ekseni için: normalize * rootChord = cm
        // Y ekseni için: normalize * height = cm
        const getStepSize = (scale, dimensionCm) => {
            const minPixelSpacing = 40;
            // Ana canvas'taki gibi cm cinsinden adımlar
            const possibleSteps = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
            
            for (let step of possibleSteps) {
                // Adımı normalize koordinatlara çevir (cm / dimensionCm)
                const normalizedStep = step / dimensionCm;
                if (normalizedStep * scale >= minPixelSpacing) {
                    return normalizedStep;
                }
            }
            return 1.0 / dimensionCm; // Fallback
        };
        
        // X ekseni için ölçek (rootChord kullanarak)
        const stepSizeX = getStepSize(this.finDrawer.scale, rootChord);
        const pixelStepX = stepSizeX * this.finDrawer.scale;
        
        // Y ekseni için ölçek (height kullanarak)
        const stepSizeY = getStepSize(this.finDrawer.scale, height);
        const pixelStepY = stepSizeY * this.finDrawer.scale;
        
        // Ölçek işaretleri ve sayıları
        ctx.fillStyle = '#333';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        
        // Get unit info for displaying values
        const unitInfo = this.getUnitSystemInfo();
        const currentSystem = this.getCurrentUnitSystem();
        
        // Determine decimal precision based on unit system
        // MKS (meters) needs decimal places, others can use integers
        const getDisplayValue = (value: number): string => {
            if (currentSystem === 'MKS') {
                // For MKS, use 2 decimal places for small values, 1 for medium, 0 for large
                if (Math.abs(value) < 1) {
                    return value.toFixed(2);
                } else if (Math.abs(value) < 10) {
                    return value.toFixed(1);
                } else {
                    return value.toFixed(0);
                }
            } else {
                return value.toFixed(0);
            }
        };
        
        // Sol cetvel ölçekleri (Y ekseni) - originY'den başlayarak
        const startY = Math.floor((rulerSize - this.finDrawer.originY) / pixelStepY) * pixelStepY + this.finDrawer.originY;
        for (let y = startY; y < canvas.height; y += pixelStepY) {
            const normalizedDistance = (y - this.finDrawer.originY) / this.finDrawer.scale;
            const distanceCm = normalizedDistance * height; // Normalize değeri cm'ye çevir
            if (Math.abs(distanceCm) >= 0.1) { // 0'a çok yakın değerleri atla
                // Convert from cm to current unit system
                const distanceInM = distanceCm / 100; // cm to m
                const convertedDistance = this.convertLengthFromMKS(distanceInM);
                
                ctx.beginPath();
                ctx.moveTo(rulerSize - 10, y);
                ctx.lineTo(rulerSize, y);
                ctx.stroke();
                
                ctx.fillText(getDisplayValue(convertedDistance), rulerSize/2, y + 3);
            }
        }
        
        // Üst cetvel ölçekleri (X ekseni) - originX'den başlayarak
        const startX = Math.floor((rulerSize - this.finDrawer.originX) / pixelStepX) * pixelStepX + this.finDrawer.originX;
        for (let x = startX; x < canvas.width; x += pixelStepX) {
            const normalizedDistance = (x - this.finDrawer.originX) / this.finDrawer.scale;
            const distanceCm = normalizedDistance * rootChord; // Normalize değeri cm'ye çevir
            if (Math.abs(distanceCm) >= 0.1) { // 0'a çok yakın değerleri atla
                // Convert from cm to current unit system
                const distanceInM = distanceCm / 100; // cm to m
                const convertedDistance = this.convertLengthFromMKS(distanceInM);
                
                ctx.beginPath();
                ctx.moveTo(x, rulerSize - 10);
                ctx.lineTo(x, rulerSize);
                ctx.stroke();
                
                ctx.fillText(getDisplayValue(convertedDistance), x, rulerSize/2);
            }
        }
        
        // Merkez işaretleri (0,0) - origin pozisyonunda
        ctx.fillStyle = '#e74c3c';
        ctx.font = '12px Arial';
        ctx.fillText('0', rulerSize/2, this.finDrawer.originY + 3);
        ctx.fillText('0', this.finDrawer.originX, rulerSize/2);
        
        // Cetvel birim etiketleri için köşe kutusu
        ctx.fillStyle = '#f0f0f0';
        ctx.fillRect(0, 0, rulerSize, rulerSize);
        ctx.strokeStyle = '#333';
        ctx.strokeRect(0, 0, rulerSize, rulerSize);
    }

    // Fin canvas için ızgara çizimi (ana canvas mantığına göre)
    private drawFinGrid(): void {
        const { canvas, ctx } = this.finDrawer;
        const rulerSize = 30;
        
        // Dinamik ızgara boyutu hesaplama - minimum 40 piksel aralık
        const getGridSize = (scale) => {
            const minPixelSpacing = 40;
            const possibleSteps = [0.1, 0.2, 0.5, 1.0];
            
            for (let step of possibleSteps) {
                if (step * scale >= minPixelSpacing) {
                    return step;
                }
            }
            return 1.0; // Fallback
        };
        
        const gridSize = getGridSize(this.finDrawer.scale);
        const pixelGridSize = gridSize * this.finDrawer.scale;
        
        ctx.strokeStyle = '#e0e0e0';
        ctx.lineWidth = 0.5;
        
        // Sol kenardan başlayarak dikey çizgileri çiz
        const startX = Math.floor((rulerSize - this.finDrawer.originX) / pixelGridSize) * pixelGridSize + this.finDrawer.originX;
        for (let x = startX; x < canvas.width; x += pixelGridSize) {
            ctx.beginPath();
            ctx.moveTo(x, rulerSize);
            ctx.lineTo(x, canvas.height);
            ctx.stroke();
        }
        
        // Üst kenardan başlayarak yatay çizgileri çiz
        const startY = Math.floor((rulerSize - this.finDrawer.originY) / pixelGridSize) * pixelGridSize + this.finDrawer.originY;
        for (let y = startY; y < canvas.height; y += pixelGridSize) {
            ctx.beginPath();
            ctx.moveTo(rulerSize, y);
            ctx.lineTo(canvas.width, y);
            ctx.stroke();
        }
    }

    // Fin canvas için zoom ve pan etkileşimleri
    private setupFinCanvasInteractions(): void {
        const finCanvas = this.finDrawer.canvas;
        
        // Fare tekerleği ile zoom
        finCanvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            
            const rect = finCanvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
            const newScale = this.finDrawer.scale * zoomFactor;
            
            // Scale sınırlarını kontrol et
            if (newScale >= this.finDrawer.minScale && newScale <= this.finDrawer.maxScale) {
                // Zoom merkezini mouse pozisyonuna göre ayarla
                const worldX = (mouseX - this.finDrawer.originX) / this.finDrawer.scale;
                const worldY = (mouseY - this.finDrawer.originY) / this.finDrawer.scale;
                
                this.finDrawer.scale = newScale;
                
                // Origin'i mouse pozisyonuna göre ayarla
                this.finDrawer.originX = mouseX - worldX * this.finDrawer.scale;
                this.finDrawer.originY = mouseY - worldY * this.finDrawer.scale;
                
                this.drawFinShapeOnModal();
            }
        });

        // Mouse down - ÖNCE nokta kontrolü, SONRA pan
        finCanvas.addEventListener('mousedown', (e) => {
            const rect = finCanvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            // Dünya koordinatlarına dönüştür
            const worldX = (mouseX - this.finDrawer.originX) / this.finDrawer.scale;
            const worldY = (mouseY - this.finDrawer.originY) / this.finDrawer.scale;
            
            // Nokta tespiti - piksel bazlı tolerans (daha hassas)
            const pointRadiusPixels = 8; // drawFinShapeOnModal'da kullanılan nokta yarıçapı
            const tolerancePixels = pointRadiusPixels + 5; // 5 piksel ekstra tolerans
            const tolerance = tolerancePixels / this.finDrawer.scale;
            
            for (let i = 0; i < this.finDrawer.points.length; i++) {
                const p = this.finDrawer.points[i];
                const dist = Math.sqrt(Math.pow(p.x - worldX, 2) + Math.pow(p.y - worldY, 2));
                if (dist < tolerance) {
                    // Bir noktaya tıklandı - nokta sürükleme moduna geç
                    this.finDrawer.draggingPoint = i;
                    this.finDrawer.isDragging = false; // Pan'ı devre dışı bırak
                    finCanvas.style.cursor = 'move';
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }
            
            // Nokta bulunamadı - pan moduna geç
            this.finDrawer.draggingPoint = null;
            this.finDrawer.isDragging = true;
            this.finDrawer.lastMouseX = e.clientX;
            this.finDrawer.lastMouseY = e.clientY;
            finCanvas.style.cursor = 'grabbing';
        });

        // Mouse move - nokta sürükleme, pan veya hover kontrolü
        finCanvas.addEventListener('mousemove', (e) => {
            const rect = finCanvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            // Nokta sürükleme modunda mı?
            if (this.finDrawer.draggingPoint !== null) {
                // Dünya koordinatlarına dönüştür
                const worldX = (mouseX - this.finDrawer.originX) / this.finDrawer.scale;
                const worldY = (mouseY - this.finDrawer.originY) / this.finDrawer.scale;

                // Alttaki iki nokta (0,1) sadece yatay hareket, üstteki noktalar (2,3) her yöne serbest
                if (this.finDrawer.draggingPoint === 0 || this.finDrawer.draggingPoint === 1) {
                    // Alttaki noktalar: sadece yatay hareket (roket gövdesinde sabit)
                    this.finDrawer.points[this.finDrawer.draggingPoint] = { 
                        x: worldX, 
                        y: this.finDrawer.points[this.finDrawer.draggingPoint].y 
                    };
                } else {
                    // Üstteki noktalar: her yöne serbest hareket
                    this.finDrawer.points[this.finDrawer.draggingPoint] = { x: worldX, y: worldY };
                }
                
                finCanvas.style.cursor = 'move';
                this.drawFinShapeOnModal();
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            
            // Pan modunda mı?
            if (this.finDrawer.isDragging) {
                const deltaX = e.clientX - this.finDrawer.lastMouseX;
                const deltaY = e.clientY - this.finDrawer.lastMouseY;
                
                this.finDrawer.originX += deltaX;
                this.finDrawer.originY += deltaY;
                
                this.finDrawer.lastMouseX = e.clientX;
                this.finDrawer.lastMouseY = e.clientY;
                
                finCanvas.style.cursor = 'grabbing';
                this.drawFinShapeOnModal();
                e.preventDefault();
                return;
            }
            
            // Hover kontrolü - nokta üzerinde mi?
            const worldX = (mouseX - this.finDrawer.originX) / this.finDrawer.scale;
            const worldY = (mouseY - this.finDrawer.originY) / this.finDrawer.scale;
            
            // Piksel bazlı tolerans (nokta yarıçapı + biraz ekstra)
            const pointRadiusPixels = 8; // drawFinShapeOnModal'da kullanılan nokta yarıçapı
            const tolerancePixels = pointRadiusPixels + 5; // 5 piksel ekstra tolerans
            const tolerance = tolerancePixels / this.finDrawer.scale;
            
            let pointHovered = false;
            for (let i = 0; i < this.finDrawer.points.length; i++) {
                const p = this.finDrawer.points[i];
                const dist = Math.sqrt(Math.pow(p.x - worldX, 2) + Math.pow(p.y - worldY, 2));
                if (dist < tolerance) {
                    pointHovered = true;
                    finCanvas.style.cursor = 'pointer';
                    break;
                }
            }
            
            if (!pointHovered) {
                finCanvas.style.cursor = 'default';
            }
        });

        // Mouse up - hem nokta hem pan'i bitir
        finCanvas.addEventListener('mouseup', (e) => {
            if (this.finDrawer.draggingPoint !== null) {
                this.finDrawer.draggingPoint = null;
                // Cursor'ı hover durumuna göre ayarla (mouse move event'i bunu yapacak)
            }
            if (this.finDrawer.isDragging) {
                this.finDrawer.isDragging = false;
                // Cursor'ı hover durumuna göre ayarla (mouse move event'i bunu yapacak)
            }
        });
        
        // Mouse leave - sürükleme işlemini iptal et
        finCanvas.addEventListener('mouseleave', (e) => {
            if (this.finDrawer.draggingPoint !== null) {
                this.finDrawer.draggingPoint = null;
            }
            if (this.finDrawer.isDragging) {
                this.finDrawer.isDragging = false;
            }
            finCanvas.style.cursor = 'default';
        });
    }

    private drawFinShapeOnModal(): void {
        const { canvas, ctx, points } = this.finDrawer;
        
        // Kanvası temizle ve beyaz arka plan çiz
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        // Arka planı ve ölçekleri çiz
        this.drawFinGrid();
        this.drawFinRulers();

        // Koordinat sistemini kaydet ve dönüştür
        ctx.save();
        ctx.translate(this.finDrawer.originX, this.finDrawer.originY);
        ctx.scale(this.finDrawer.scale, this.finDrawer.scale);

        // YENİ DİNAMİK KILAVUZ ÇİZİMİ
        // --------------------------------------------------
        // Roket Gövdesi Kılavuzu (Dinamik)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
        
        // Görünen alanın dünya koordinatlarındaki başlangıç X'ini ve genişliğini hesapla
        const visibleWorldX = (0 - this.finDrawer.originX) / this.finDrawer.scale;
        const visibleWorldWidth = this.finDrawer.canvas.width / this.finDrawer.scale;
        
        // Kılavuzu bu dinamik değerlerle çiz
        ctx.fillRect(visibleWorldX, 1.0, visibleWorldWidth, 0.15);

        // Kılavuz Etiketi (Dinamik)
        ctx.fillStyle = '#666';
        // Yazı boyutunun zoom'dan etkilenmemesi için scale'e böl
        const fontSize = 12 / this.finDrawer.scale;
        ctx.font = `${fontSize}px Arial`;
        ctx.textAlign = 'center';
        ctx.fillText(this.translate.instant('designStudio.canvasBodyGuide'), 0.5, 1.075); // Metni yeni merkeze ayarla
        // --------------------------------------------------

        // Fin poligonunu çiz (artık normalize koordinatları doğrudan kullanabiliriz)
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
            ctx.lineTo(points[i].x, points[i].y);
        }
        ctx.closePath();
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 3 / this.finDrawer.scale; // Scale'e göre ayarlanmış çizgi kalınlığı
        ctx.stroke();
        ctx.fillStyle = 'rgba(52, 152, 219, 0.2)';
        ctx.fill();

        // Sürüklenebilir noktaları çiz
        points.forEach((p, index) => {
            ctx.beginPath();
            const pointRadius = 8 / this.finDrawer.scale; // Scale'e göre ayarlanmış nokta boyutu
            ctx.arc(p.x, p.y, pointRadius, 0, 2 * Math.PI);
            ctx.fillStyle = '#3498db';
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2 / this.finDrawer.scale;
            ctx.stroke();
            
            // Nokta numarasını yaz
            ctx.fillStyle = '#fff';
            ctx.font = `bold ${12 / this.finDrawer.scale}px Arial`; // Scale'e göre ayarlanmış font
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(index + 1, p.x, p.y);
        });

        // Koordinat sistemini eski haline getir
        ctx.restore();
        
        // En son olarak tabloyu güncelle
        this.renderFinCoordinatesTable();
    }


    saveFinShape(): void {
        // Normalize edilmiş noktaları ana fin objesine kaydet
        this.fins.customPoints = this.finDrawer.points;
        this.closeFinDrawer();
        this.draw(); // Ana canvas'ı güncelle
    }

    resetFinShape(): void {
        // Varsayılan trapezoid noktalarına dön (alt kenardan yukarıya doğru)
        // İlk iki nokta (taban) tam olarak y=1.0'da (dünya koordinat sisteminin en altı)
        this.finDrawer.points = [
            { x: 0.1, y: 1.0 }, { x: 0.9, y: 1.0 }, 
            { x: 0.7, y: 0.2 }, { x: 0.2, y: 0.2 }
        ];
        this.drawFinShapeOnModal();
    }

    /** Dışa aktarma ve tutarlılık için birleşik bileşen listesi (iç parçalar dahil) */
    private syncComponentsArray(): void {
        this.components = [
            this.noseCone,
            ...this.bodyComponents,
            ...this.internalComponents,
            ...this.finsList,
            this.engine
        ];
    }

    exportRocket(): void {
        this.syncComponentsArray();
        const rocketData = {
            components: this.components,
            launchConditions: this.launchConditions,
            bucklingSettings: this.bucklingSettings,
            customMaterials: this.customMaterials,
            timestamp: new Date().toISOString(),
            version: '1.1'
        };
        
        const dataStr = JSON.stringify(rocketData, null, 2);
        const dataBlob = new Blob([dataStr], {type: 'application/json'});
        
        const link = document.createElement('a');
        link.href = URL.createObjectURL(dataBlob);
        link.download = `rocket-design-${Date.now()}.json`;
        link.click();
    }

    importRocket(file: File): void {
        const reader = new FileReader();
        
        reader.onload = (e: ProgressEvent<FileReader>) => {
            try {
                const fileContent = e.target?.result as string;
                const rocketData = JSON.parse(fileContent);
                
                if (!rocketData.components || !Array.isArray(rocketData.components)) {
                    this.showAlert(this.translate.instant('designStudio.importMessages.invalidFormat'), 'error');
                    return;
                }

                this.editingBodyComponentId = null;
                this.editingInternalComponentId = null;
                this.editingFinId = null;
                this.editingFinBackup = null;
                this.actionMenuNodeId = null;
                this.treeRenamingId = null;
                this.highlightedComponentId = null;
                
                // Components array'inden bileşenleri ayır
                const importedComponents = rocketData.components;
                if (rocketData.launchConditions) {
                    this.launchConditions = {
                        ...this.launchConditions,
                        ...rocketData.launchConditions
                    };
                }
                if (rocketData.bucklingSettings) {
                    this.bucklingSettings = {
                        ...this.bucklingSettings,
                        ...rocketData.bucklingSettings
                    };
                }
                if (rocketData.customMaterials != null && typeof rocketData.customMaterials === 'object') {
                    this.customMaterials = { ...rocketData.customMaterials };
                } else {
                    this.customMaterials = {};
                }
                
                // Nose Cone'u bul ve yükle
                const noseConeData = importedComponents.find((comp: any) => comp.type === 'noseCone');
                if (noseConeData) {
                    this.noseCone = { ...noseConeData };
                }
                
                // Body Components'leri bul ve yükle (bodyTube ve transition)
                const bodyComponentsData = importedComponents.filter((comp: any) => 
                    comp.type === 'bodyTube' || comp.type === 'transition'
                );
                this.bodyComponents = bodyComponentsData.length > 0
                    ? bodyComponentsData.map((comp: any) => ({ ...comp }))
                    : [];
                
                // Internal Components'leri bul ve yükle — dosyada yoksa veya liste boşsa mevcut iç bileşenleri temizle
                const internalComponentsData = importedComponents.filter((comp: any) => 
                    comp.type === 'innerTube' || 
                    comp.type === 'bulkhead' || 
                    comp.type === 'engineBlock' || 
                    comp.type === 'parachute' || 
                    comp.type === 'shockCord' || 
                    comp.type === 'massComponent' ||
                    comp.type === 'avionicsPart'
                );
                this.internalComponents = internalComponentsData.map((comp: any) => {
                    const mappedComp = { ...comp };
                    if (comp.type === 'bulkhead' || comp.type === 'engineBlock') {
                        if (!mappedComp.outerDiameter) {
                            const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === mappedComp.parentId);
                            mappedComp.outerDiameter = parentBodyTube ? parentBodyTube.diameter : 10;
                        }
                        if (mappedComp.innerDiameter === undefined) {
                            mappedComp.innerDiameter = 0;
                        }
                    }
                    if (mappedComp.type === 'parachute') {
                        this.ensureParachuteExtendedFields(mappedComp);
                    }
                    return mappedComp;
                });
                
                // Fins'leri bul ve yükle (type'ı 'noseCone', 'bodyTube', 'transition', 'engine' ve internal component tipleri olmayan ve name property'si olan component'ler)
                const finsData = importedComponents.filter((comp: any) => 
                    comp.type !== 'noseCone' && 
                    comp.type !== 'bodyTube' && 
                    comp.type !== 'transition' &&
                    comp.type !== 'engine' && 
                    comp.type !== 'innerTube' &&
                    comp.type !== 'bulkhead' &&
                    comp.type !== 'engineBlock' &&
                    comp.type !== 'parachute' &&
                    comp.type !== 'shockCord' &&
                    comp.type !== 'massComponent' &&
                    comp.type !== 'avionicsPart' &&
                    comp.name && 
                    (comp.rootChord !== undefined || comp.count !== undefined)
                );
                if (finsData.length > 0) {
                    this.finsList = finsData.map((comp: any) => ({ ...comp }));
                    this.fins = this.finsList[0];
                    this.activeFinIndex = 0;
                } else {
                    const fallback = this.createDefaultFin(this.finSetDefaultName(1));
                    this.finsList = [fallback];
                    this.fins = fallback;
                    this.activeFinIndex = 0;
                }
                
                // Engine'i bul ve yükle
                const engineData = importedComponents.find((comp: any) => comp.type === 'engine');
                if (engineData) {
                    this.engine = { ...engineData };
                }
                
                this.syncComponentsArray();
                
                // Tüm input alanlarını güncelle
                this.updateAllInputFields();
                
                // Tüm form kontrollerini güncelle (select, checkbox, input, textarea)
                this.updateAllNoseConeFormControls();
                this.updateAllBodyComponentsFormControls();
                this.updateAllFinsFormControls();
                this.updateAllEngineFormControls();
                this.updateLaunchConditionsUI();
                // Internal components inputs are already updated by updateAllInputFields -> updateInternalComponentsModalInputs
                
                // UI'ı güncelle
                this.updateRocketInfo();
                this.ensureDefaultColors();
                this.updateNoseConeProperties();
                this.updateAllBodyComponents();
                this.updateFinsProperties();
                this.updateEngineProperties();
                this.renderBodyComponents();
                this.refreshFinSelector();
                this.refreshNoseConeColorControls();
                this.refreshFinColorControls();
                this.refreshEngineColorControls();
                this.safeRenderComponentList();
                this.assignComponentNumbers();
                
                // Bileşen ağacını güncelle
                this.updateComponentTree();
                
                // Roketi canvas merkezine al (Design Analysis PDF'deki gibi)
                this.centerRocketOnCanvas();
                
                if (this.canvas && this.ctx) {
                    this.applyRocketCanvasHiDPI();
                }
                // Canvas'ı yeniden çiz (clearCanvas dahil tüm çizim işlemleri)
                this.draw();
                
                this.showAlert(this.translate.instant('designStudio.importMessages.loadSuccess'), 'success');
                
                // File input'u temizle
                const fileInput = document.getElementById('importFileInput') as HTMLInputElement;
                if (fileInput) {
                    fileInput.value = '';
                }
            } catch (error) {
                console.error('Import hatası:', error);
                this.showAlert(this.translate.instant('designStudio.importMessages.loadError'), 'error');
            }
        };
        
        reader.onerror = () => {
            this.showAlert(this.translate.instant('designStudio.importMessages.readError'), 'error');
        };
        
        reader.readAsText(file);
    }


    // Üretici listesini çek ve dropdown'ı doldur
    async loadManufacturers(): Promise<void> {
        const manufacturerSelect = document.getElementById('engineManufacturer');
        
        try {
            const manufacturers = await this.motorDataService.getManufacturers();
            this.populateManufacturerDropdown(manufacturers);
        } catch (error) {
            console.error('Üretici listesi yükleme hatası:', error);
            manufacturerSelect.innerHTML = '<option value="">Hata oluştu</option>';
        }
    }


    // Üretici dropdown'ını doldur
    private populateManufacturerDropdown(manufacturers: string[]): void {
        const manufacturerSelect = document.getElementById('engineManufacturer');
        manufacturerSelect.innerHTML = '<option value="">Tüm üreticiler</option>';
        
        manufacturers.forEach(manufacturer => {
            if (manufacturer && manufacturer.trim()) {
                const option = document.createElement('option');
                option.value = manufacturer.trim();
                option.textContent = manufacturer.trim();
                manufacturerSelect.appendChild(option);
            }
        });
    }

    // Özel motor verilerini yükle
    private async loadCustomMotorData(motorId: string): Promise<void> {
        if (motorId === 'custom-aerotech-n3300r') {
            // AeroTech N3300R motor verilerini yükle
            const motorData = {
                motorId: 'custom-aerotech-n3300r',
                manufacturerAbbrev: 'AeroTech',
                designation: 'N3300R',
                diameter: 98,
                length: 1046,
                totalWeightG: 12054,
                propWeightG: 7512,
                avgThrustN: 3168.0,
                maxThrustN: 4301.0,
                totImpulseNs: 14041.0,
                burnTimeS: 4.4,
                delays: 'P',
                impulseClass: 'N',
                type: 'reload',
                availability: 'regular',
                propInfo: 'Redline',
                certOrg: 'Tripoli Rocketry Association, Inc.',
                certDesignation: 'N3300R-PS',
                motorCase: 'RMS-98/15360',
                sparky: false,
                delayAdjustable: false,
                hazmatShipping: true
            };
            
            // UI'daki inputları güncelle - API motorları ile tutarlı format
            document.getElementById('engineLength').value = motorData.length.toFixed(1);
            document.getElementById('engineDiameter').value = motorData.diameter.toFixed(1);
            document.getElementById('engineTotalWeight').value = motorData.totalWeightG.toFixed(1);
            document.getElementById('enginePropellantWeight').value = motorData.propWeightG.toFixed(1);
            document.getElementById('engineThrust').value = motorData.avgThrustN.toFixed(1);
            document.getElementById('engineMaxThrust').value = motorData.maxThrustN.toFixed(1);
            document.getElementById('engineTotalImpulseInput').value = motorData.totImpulseNs.toFixed(1);
            document.getElementById('engineBurnTime').value = motorData.burnTimeS.toFixed(2);
            document.getElementById('engineDelay').value = motorData.delays;
            

            // Engine nesnesini güncelle
            this.engine.length = motorData.length;
            this.engine.diameter = motorData.diameter;
            this.engine.totalWeight = motorData.totalWeightG;
            this.engine.propellantWeight = motorData.propWeightG;
            this.engine.thrust = motorData.avgThrustN;
            this.engine.burnTime = motorData.burnTimeS;
            this.engine.delay = motorData.delays;
            
            // Ek verileri engine nesnesine ekle
            this.engine.maxThrust = motorData.maxThrustN;
            this.engine.totalImpulse = motorData.totImpulseNs;
            this.engine.avgThrustAPI = motorData.avgThrustN;
            this.engine.burnTimeAPI = motorData.burnTimeS;
            this.engine.impulseClass = motorData.impulseClass;
            this.engine.propInfo = motorData.propInfo;
            this.engine.certOrg = motorData.certOrg;
            this.engine.motorType = motorData.type;
            this.engine.availability = motorData.availability;
            this.engine.sparky = motorData.sparky;
            this.engine.delayAdjustable = motorData.delayAdjustable;

            this.updateEngineProperties();
            this.updateRocketInfo();
            this.draw();
        }
    }

    // Özel motorları ekle - sadece AeroTech araması yapıldığında
    private addCustomMotors(engineSelect: HTMLSelectElement, manufacturer: string): void {
        // Sadece AeroTech üreticisi ile arama yapıldığında özel motorları ekle
        if (manufacturer && manufacturer.toLowerCase().includes('aerotech')) {
            // AeroTech N3300R motoru
            const aerotechN3300R = {
                motorId: 'custom-aerotech-n3300r',
                manufacturerAbbrev: 'AeroTech',
                designation: 'N3300R',
                diameter: 98,
                length: 1046,
                totalWeightG: 12054,
                propWeightG: 7512,
                avgThrustN: 3168.0,
                maxThrustN: 4301.0,
                totImpulseNs: 14041.0,
                burnTimeS: 4.4,
                delays: 'P',
                impulseClass: 'N',
                type: 'reload',
                availability: 'regular',
                propInfo: 'Redline',
                certOrg: 'Tripoli Rocketry Association, Inc.',
                certDesignation: 'N3300R-PS',
                motorCase: 'RMS-98/15360',
                sparky: false,
                delayAdjustable: false,
                hazmatShipping: true
            };
            
            const option = document.createElement('option');
            option.value = aerotechN3300R.motorId;
            option.textContent = `${aerotechN3300R.manufacturerAbbrev} ${aerotechN3300R.designation} (Ø${aerotechN3300R.diameter}mm)`;
            engineSelect.appendChild(option);
            
            // Özel motorları lastSearchResults'a ekle
            if (!this.lastSearchResults) {
                this.lastSearchResults = [];
            }
            this.lastSearchResults.push(aerotechN3300R);
        }
    }

    // Local motor verilerinden arama
    async searchMotors(): Promise<void> {
        const manufacturer = (document.getElementById('engineManufacturer') as HTMLSelectElement).value;
        const nameSearch = (document.getElementById('engineNameSearch') as HTMLInputElement).value.trim();
        const engineSelect = document.getElementById('engineSelect');
        const searchButton = document.getElementById('searchEngineBtn');

        searchButton.textContent = 'Aranıyor...';
        searchButton.disabled = true;
        engineSelect.innerHTML = '<option value="">Sonuçlar yükleniyor...</option>';

        try {
            const motors = await this.motorDataService.searchMotors(manufacturer, undefined, nameSearch);

            engineSelect.innerHTML = '';

            if (motors && motors.length > 0) {
                // Search sonuçlarını sakla
                this.lastSearchResults = motors;
                
                engineSelect.innerHTML = '<option value="">Özel Motor / Bir motor seçin...</option>';
                
                // Benzersiz motorları ekle (value değerine göre)
                const addedValues = new Set<string>();
                motors.forEach(motor => {
                    const value = `${motor.uretici}-${motor.tanimlama}`;
                    if (!addedValues.has(value)) {
                        addedValues.add(value);
                        const option = document.createElement('option');
                        option.value = value;
                        option.textContent = `${motor.uretici} ${motor.tanimlama} (Ø${motor.cap_mm}mm)`;
                        engineSelect.appendChild(option);
                    }
                });
            } else {
                engineSelect.innerHTML = '<option value="">Sonuç bulunamadı.</option>';
            }
        } catch (error) {
            console.error('Motor arama hatası:', error);
            engineSelect.innerHTML = '<option value="">Arama başarısız oldu.</option>';
            this.showAlert("Motorlar aranırken bir hata oluştu. Lütfen tarayıcı konsolunu kontrol edin.", 'error');
        } finally {
            searchButton.textContent = 'Motor Ara';
            searchButton.disabled = false;
        }
    }

    // Modal opening methods
    openNoseConeModal(): void {
        const modal = document.getElementById('noseConeModal');
        if (modal) {
            // Backup current state before opening modal
            this.backupNoseConeState();
            this.openFinOverlay(modal);
            this.setupNoseConeModalEvents();
            // Update input fields with current unit system values
            this.updateNoseConeModalInputs();
        }
    }

    openBodyComponentsModal(): void {
        const modal = document.getElementById('bodyComponentsModal');
        if (modal) {
            // Backup current state before opening modal
            this.backupBodyComponentsState();
            this.openFinOverlay(modal);
            this.setupBodyComponentsModalEvents();
        }
    }

    openInternalComponentsModal(): void {
        const modal = document.getElementById('internalComponentsModal');
        if (modal) {
            // Backup current state before opening modal
            this.backupInternalComponentsState();
            this.openFinOverlay(modal);
            this.setupInternalComponentsModalEvents();
            // Apply styles to internal components when modal opens
            this.applyInternalComponentsStyles();
        }
    }

    private applyInternalComponentsStyles(): void {
        // Eski container kaldırıldı - bu fonksiyon artık kullanılmıyor
    }

    openFinsModal(): void {
        const modal = document.getElementById('finsModal');
        if (modal) {
            // Backup current state before opening modal
            this.backupFinsState();
            this.updateFinsUI();
            this.openFinOverlay(modal);
            this.setupFinsModalEvents();
            // Update input fields with current unit system values
            this.updateFinsModalInputs();
        }
    }

    openEngineModal(): void {
        const modal = document.getElementById('engineModal');
        if (modal) {
            // Backup current state before opening modal
            this.backupEngineState();
            this.openFinOverlay(modal);
            this.setupEngineModalEvents();
            // Update input fields with current unit system values
            this.updateEngineModalInputs();
            // Refresh engine parent body selection
            this.refreshEngineParentSelection();
        }
    }

    openLaunchConditionsModal(): void {
        const modal = document.getElementById('launchConditionsModal');
        if (modal) {
            this.backupLaunchConditionsState();
            this.openFinOverlay(modal);
            this.setupLaunchConditionsModalEvents();
            this.updateHTMLLabels();
            this.updateLaunchConditionsUI();
        }
    }

    // Modal event setup methods
    private setupNoseConeModalEvents(): void {
        const closeBtn = document.getElementById('closeNoseConeModalBtn');
        const saveBtn = document.getElementById('saveNoseConeBtn');
        const cancelBtn = document.getElementById('cancelNoseConeBtn');
        const modal = document.getElementById('noseConeModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('noseConeModal');
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateNoseConeProperties();
                this.updateComponentStatus('noseConeBox', 'noseConeStatus', true);
                this.updateComponentTree();
                this.closeModal('noseConeModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelNoseConeChanges();
                this.closeModal('noseConeModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('noseConeModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        // Sekme değiştirme işlevselliği
        this.setupNoseConeTabs();

        // Setup custom material modal events for nose cone
        this.setupCustomMaterialModalEvents();
    }

    private setupNoseConeTabs(): void {
        const tabs = document.querySelectorAll('.nose-cone-tab');
        const tabContents = document.querySelectorAll('.nose-cone-tab-content');

        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const targetTab = tab.getAttribute('data-tab');
                
                // Tüm sekmeleri deaktif et
                tabs.forEach(t => t.classList.remove('active'));
                tabContents.forEach(content => content.classList.remove('active'));
                
                // Seçilen sekmeyi aktif et
                tab.classList.add('active');
                const targetContent = document.getElementById(`tab-${targetTab}`);
                if (targetContent) {
                    targetContent.classList.add('active');
                }
            });
        });
    }

    private setupBodyComponentsModalEvents(): void {
        const closeBtn = document.getElementById('closeBodyComponentsModalBtn');
        const saveBtn = document.getElementById('saveBodyComponentsBtn');
        const cancelBtn = document.getElementById('cancelBodyComponentsBtn');
        const modal = document.getElementById('bodyComponentsModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('bodyComponentsModal');
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateComponentStatus('bodyComponentsBox', 'bodyComponentsStatus', true);
                this.updateComponentTree();
                this.closeModal('bodyComponentsModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelBodyComponentsChanges();
                this.closeModal('bodyComponentsModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('bodyComponentsModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        // Setup custom material modal events for body components
        this.setupCustomMaterialModalEvents();
    }

    private setupInternalComponentsModalEvents(): void {
        const closeBtn = document.getElementById('closeInternalComponentsModalBtn');
        const saveBtn = document.getElementById('saveInternalComponentsBtn');
        const cancelBtn = document.getElementById('cancelInternalComponentsBtn');
        const modal = document.getElementById('internalComponentsModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('internalComponentsModal');
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateComponentStatus('internalComponentsBox', 'internalComponentsStatus', true);
                this.updateComponentTree();
                this.closeModal('internalComponentsModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelInternalComponentsChanges();
                this.closeModal('internalComponentsModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('internalComponentsModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        // Setup custom material modal events for internal components
        this.setupCustomMaterialModalEvents();
    }

    private setupFinsModalEvents(): void {
        const closeBtn = document.getElementById('closeFinsModalBtn');
        const addFinBtn = document.getElementById('addFinBtn');
        const cancelBtn = document.getElementById('cancelFinsBtn');
        const modal = document.getElementById('finsModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('finsModal');
            };
        }
        if (addFinBtn) {
            addFinBtn.onclick = () => {
                // Add new fin and open parameter modal
                this.addNewFinAndOpenModal();
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.closeModal('finsModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('finsModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        // Setup custom material modal events for fins
        this.setupCustomMaterialModalEvents();
    }

    private addNewFinAndOpenModal(): void {
        // Create new fin
        const newFinId = Date.now();
        const newFin: Fins = {
            id: newFinId,
            name: `Fin Seti ${this.finsList.length + 1}`,
            type: 'trapezoidal',
            count: 4,
            rootChord: 12,
            tipChord: 6,
            height: 8,
            sweepLength: 4,
            sweepAngle: 15,
            thickness: 3,
            crossSection: 'square',
            material: 'plastic',
            positionOffset: 0,
            customPoints: [],
            x: 0,
            y: 0,
            parentBodyId: this.bodyComponents.length > 0 ? this.bodyComponents[0].id : null,
            useDefaultColor: true,
            customColor: '#3498db',
            notes: ''
        };
        
        this.finsList.push(newFin);
        this.activeFinIndex = this.finsList.length - 1;
        this.fins = newFin;
        
        this.updateComponentTree();
        this.draw();
        
        // Close add modal and open parameter modal
        this.closeModal('finsModal');
        this.isNewlyAddedFin = true;
        this.openFinParameterModal(newFinId);
    }

    private setupEngineModalEvents(): void {
        const closeBtn = document.getElementById('closeEngineModalBtn');
        const saveBtn = document.getElementById('saveEngineBtn');
        const cancelBtn = document.getElementById('cancelEngineBtn');
        const modal = document.getElementById('engineModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('engineModal');
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateEngineProperties();
                this.updateComponentStatus('engineBox', 'engineStatus', true);
                this.updateComponentTree();
                this.closeModal('engineModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelEngineChanges();
                this.closeModal('engineModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('engineModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        // Engine parent body selection
        const engineParentBodySelect = document.getElementById('engineParentBodySelect') as HTMLSelectElement;
        if (engineParentBodySelect) {
            engineParentBodySelect.addEventListener('change', (e) => {
                const value = (e.target as HTMLSelectElement).value;
                const parsed = parseInt(value, 10);
                if (this.engine) {
                    this.engine.parentBodyId = !isNaN(parsed) ? parsed : null;
                    this.updateComponentTree();
                    this.draw();
                }
            });
        }

        // Sekme değiştirme işlevselliği
        this.setupEngineModalTabs();

        // Setup custom material modal events for engine
        this.setupCustomMaterialModalEvents();
    }

    private setupEngineModalTabs(): void {
        const tabs = document.querySelectorAll('.engine-tab');
        const tabContents = document.querySelectorAll('.engine-tab-content');

        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const targetTab = tab.getAttribute('data-tab');
                
                // Tüm sekmeleri deaktif et
                tabs.forEach(t => t.classList.remove('active'));
                tabContents.forEach(content => content.classList.remove('active'));
                
                // Seçilen sekmeyi aktif et
                tab.classList.add('active');
                const targetContent = document.getElementById(`tab-${targetTab}`);
                if (targetContent) {
                    targetContent.classList.add('active');
                }
            });
        });
    }

    private setupLaunchConditionsModalEvents(): void {
        const closeBtn = document.getElementById('closeLaunchConditionsModalBtn');
        const saveBtn = document.getElementById('saveLaunchConditionsBtn');
        const cancelBtn = document.getElementById('cancelLaunchConditionsBtn');
        const modal = document.getElementById('launchConditionsModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeModal('launchConditionsModal');
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateLaunchConditionsProperties();
                this.updateComponentStatus('launchConditionsBox', 'launchConditionsStatus', true);
                this.closeModal('launchConditionsModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelLaunchConditionsChanges();
                this.closeModal('launchConditionsModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('launchConditionsModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    /** Launch Conditions: MKS iç uzunluk (m) → giriş alanı (seçili birim) */
    private formatLaunchConditionsLengthInputFromMeters(valueInMeters: number): string {
        const u = this.getCurrentUnitSystem();
        const v = this.convertLengthFromMKS(valueInMeters);
        if (u === 'MMGS') return String(Math.round(v));
        if (u === 'MKS') return v.toFixed(2);
        if (u === 'CMGS') return v.toFixed(1);
        return v.toFixed(3);
    }

    /** Launch Conditions: MKS hız (m/s) → giriş alanı */
    private formatLaunchConditionsVelocityInputFromMks(ms: number): string {
        const v = this.unitSystemService.convertVelocityFromMKS(ms, this.getCurrentUnitSystem());
        return v.toFixed(2);
    }

    private readLaunchConditionsLengthInputToMeters(id: string, internalMeters: number): number {
        const el = document.getElementById(id) as HTMLInputElement;
        const parsed = el ? parseFloat(el.value) : NaN;
        const dispFb = this.convertLengthFromMKS(internalMeters);
        const display = Number.isFinite(parsed) ? parsed : dispFb;
        return Math.max(0, this.convertLengthToMKS(display));
    }

    private readLaunchConditionsVelocityInputToMks(id: string, internalMps: number): number {
        const el = document.getElementById(id) as HTMLInputElement;
        const parsed = el ? parseFloat(el.value) : NaN;
        const sys = this.getCurrentUnitSystem();
        const dispFb = this.unitSystemService.convertVelocityFromMKS(internalMps, sys);
        const display = Number.isFinite(parsed) ? parsed : dispFb;
        return Math.max(0, this.unitSystemService.convertVelocityToMKS(display, sys));
    }

    private updateLaunchConditionsUI(): void {
        const setStr = (id: string, value: string) => {
            const el = document.getElementById(id) as HTMLInputElement;
            if (el) el.value = value;
        };
        const setNum = (id: string, value: number) => {
            const el = document.getElementById(id) as HTMLInputElement;
            if (el) el.value = String(value);
        };
        if (!this.launchConditions) return;
        const lc = this.launchConditions;
        const railMeters = lc.railLengthCm / 100;

        setStr('lcAltitudeGround', this.formatLaunchConditionsLengthInputFromMeters(lc.altitudeGround));
        setNum('lcLatitudeDeg', lc.latitudeDeg);
        setStr('lcWindSpeedAvg', this.formatLaunchConditionsVelocityInputFromMks(lc.windSpeedAvg));
        setStr('lcWindSigma', this.formatLaunchConditionsVelocityInputFromMks(lc.windSigma));
        setNum('lcTurbIntensityPct', lc.turbIntensityPct);
        setNum('lcWindDirDeg', lc.windDirDeg);
        setStr('lcRailLengthCm', this.formatLaunchConditionsLengthInputFromMeters(railMeters));
        setNum('lcRailAngleDeg', lc.railAngleDeg);
    }

    private updateLaunchConditionsProperties(): void {
        const getNum = (id: string, fallback: number) => {
            const el = document.getElementById(id) as HTMLInputElement;
            const parsed = el ? parseFloat(el.value) : NaN;
            return Number.isFinite(parsed) ? parsed : fallback;
        };
        const lc = this.launchConditions;
        const altM = this.readLaunchConditionsLengthInputToMeters('lcAltitudeGround', lc.altitudeGround);
        const railM = this.readLaunchConditionsLengthInputToMeters('lcRailLengthCm', lc.railLengthCm / 100);
        const next: LaunchConditions = {
            altitudeGround: altM,
            latitudeDeg: Math.min(90, Math.max(-90, getNum('lcLatitudeDeg', lc.latitudeDeg))),
            windSpeedAvg: this.readLaunchConditionsVelocityInputToMks('lcWindSpeedAvg', lc.windSpeedAvg),
            windSigma: this.readLaunchConditionsVelocityInputToMks('lcWindSigma', lc.windSigma),
            turbIntensityPct: Math.min(100, Math.max(0, getNum('lcTurbIntensityPct', lc.turbIntensityPct))),
            windDirDeg: ((getNum('lcWindDirDeg', lc.windDirDeg) % 360) + 360) % 360,
            railLengthCm: Math.max(1, railM * 100),
            railAngleDeg: Math.min(89, Math.max(0, getNum('lcRailAngleDeg', lc.railAngleDeg)))
        };
        this.launchConditions = next;
        this.trajectoryResult = null;
        this.refreshTrajectorySimulationBindings();
        this.updateTotalRocketProperties();
    }

    private closeModal(modalId: string): void {
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.style.display = 'none';
        }
        this.updatePageScrollLock();
    }

    private initModalScrollIsolation(): void {
        if (this.modalScrollIsolationBound || typeof document === 'undefined') {
            return;
        }
        document.addEventListener('wheel', this.onModalWheelCapture, { capture: true, passive: false });
        this.modalScrollIsolationBound = true;
    }

    private hasOpenModalOverlay(): boolean {
        if (this.isPdfModalOpen) {
            return true;
        }
        return Array.from(document.querySelectorAll('.fin-modal, .app-dialog-overlay')).some((el) =>
            this.isFinOverlayVisible(el)
        );
    }

    private updatePageScrollLock(): void {
        const lock = this.hasOpenModalOverlay();
        document.documentElement.classList.toggle('rd-modal-scroll-lock', lock);
        document.body.classList.toggle('rd-modal-scroll-lock', lock);
        if (!lock) {
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
        }
    }

    private isScrollableY(el: HTMLElement): boolean {
        const oy = window.getComputedStyle(el).overflowY;
        return (
            (oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
            el.scrollHeight > el.clientHeight + 1
        );
    }

    private canScrollY(el: HTMLElement, deltaY: number): boolean {
        if (deltaY < 0) {
            return el.scrollTop > 0;
        }
        if (deltaY > 0) {
            return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        }
        return false;
    }

    private findModalScrollableForWheel(
        target: HTMLElement,
        overlay: HTMLElement,
        deltaY: number
    ): HTMLElement | null {
        const candidates: HTMLElement[] = [];
        let node: HTMLElement | null = target;
        while (node && (node === overlay || overlay.contains(node))) {
            if (this.isScrollableY(node)) {
                candidates.push(node);
            }
            node = node.parentElement;
        }

        for (const el of candidates) {
            if (this.canScrollY(el, deltaY)) {
                return el;
            }
        }

        return candidates[0] ?? null;
    }

    private handleModalWheelCapture(e: WheelEvent): void {
        const target = e.target;
        if (!(target instanceof HTMLElement)) {
            return;
        }

        const overlay = target.closest(
            '.fin-modal, .app-dialog-overlay, .pdf-modal-overlay'
        ) as HTMLElement | null;
        if (!overlay || !this.isFinOverlayVisible(overlay)) {
            return;
        }

        e.preventDefault();
        e.stopPropagation();

        const scrollable = this.findModalScrollableForWheel(target, overlay, e.deltaY);
        if (scrollable) {
            scrollable.scrollTop += e.deltaY;
        }
    }

    /** Full-screen `.fin-modal` overlays must use `display: flex` so content centers (see rocket-designer.css). */
    private openFinOverlay(modal: Element | null): void {
        if (modal instanceof HTMLElement) {
            modal.style.display = 'flex';
            this.resetFinOverlayPosition(modal);
            const modalContent = modal.querySelector('.fin-modal-content') as HTMLElement | null;
            if (modalContent) {
                this.makeModalResizable(modalContent);
            }
            this.updatePageScrollLock();
        }
    }

    private resetFinOverlayPosition(modalHost: HTMLElement): void {
        const modalContent = modalHost.querySelector('.fin-modal-content') as HTMLElement | null;
        if (!modalContent) return;

        modalContent.style.transform = 'translate(0px, 0px)';
        void modalHost.offsetHeight;
        if (this.shouldAlignFinModalToComponentPanel(modalHost)) {
            this.alignFinModalContentToComponentPanel(modalHost);
        }
    }

    private shouldAlignFinModalToComponentPanel(modalHost: HTMLElement): boolean {
        const id = modalHost.id;
        return id.length > 0 && !this.finModalIdsToolbarTop.has(id);
    }

    /** Modal kutusunun üst kenarını «Roket bileşenleri» paneli ile aynı viewport çizgisine getirir (embed / navbar / kaydırma uyumlu). */
    private alignFinModalContentToComponentPanel(modalHost: HTMLElement): void {
        if (typeof window === 'undefined') return;
        if (!this.isFinOverlayVisible(modalHost)) return;

        const modalContent = modalHost.querySelector('.fin-modal-content') as HTMLElement | null;
        const panel = this.componentPanelRef?.nativeElement;
        if (!modalContent || !panel) return;

        const panelRect = panel.getBoundingClientRect();
        const contentRect = modalContent.getBoundingClientRect();
        if (panelRect.height <= 0 || contentRect.height <= 0) return;

        const deltaY = panelRect.top - contentRect.top;

        const initial = this.getInitialTransform(modalContent);
        const defaultBase = this.getModalDragBaseOffset();
        const tx = initial.hasTransform ? initial.x : defaultBase.x;
        const ty = initial.hasTransform ? initial.y : defaultBase.y;

        modalContent.style.transform = `translate(${tx}px, ${ty + deltaY}px)`;
    }

    private isFinOverlayVisible(el: Element | null): boolean {
        if (!(el instanceof HTMLElement)) return false;
        const d = el.style.display;
        return d === 'flex' || d === 'block';
    }

    /**
     * Default `translate` for draggable modal shells: wide desktop shifts toward the canvas;
     * narrower viewports stay at (0,0) so the dialog is not pushed off-screen.
     */
    private getModalDragBaseOffset(): { x: number; y: number } {
        return { x: this.defaultModalOffsetX, y: this.defaultModalOffsetY };
    }

    /** Dar ekranda döndürme/yeniden boyutlandırmadan sonra açık modalları tekrar bileşen paneli hizasına alır. */
    private refreshOpenFinModalTransforms(): void {
        if (typeof window === 'undefined' || window.innerWidth > 1100) {
            return;
        }
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                document.querySelectorAll('.fin-modal').forEach((el) => {
                    const host = el as HTMLElement;
                    if (!this.isFinOverlayVisible(host)) return;
                    const content = host.querySelector('.fin-modal-content') as HTMLElement | null;
                    if (!content) return;
                    if (!this.shouldAlignFinModalToComponentPanel(host)) {
                        const base = this.getModalDragBaseOffset();
                        content.style.transform = `translate(${base.x}px, ${base.y}px)`;
                        return;
                    }
                    this.alignFinModalContentToComponentPanel(host);
                });
            });
        });
    }

    /** Sayfa stiline uyumlu uyarı kutusu (alert yerine). */
    showAlert(message: string, type: 'info' | 'success' | 'error' | 'warning' = 'info'): void {
        const overlay = document.getElementById('appAlertModal');
        const titleEl = document.getElementById('appAlertTitle');
        const messageEl = document.getElementById('appAlertMessage');
        if (!overlay || !messageEl) return;
        messageEl.textContent = message;
        const titleKeys: Record<string, string> = {
            info: 'designStudio.appDialog.alertTitleInfo',
            success: 'designStudio.appDialog.alertTitleSuccess',
            error: 'designStudio.appDialog.alertTitleError',
            warning: 'designStudio.appDialog.alertTitleWarning'
        };
        const key = titleKeys[type] ?? titleKeys.info;
        if (titleEl) titleEl.textContent = this.translate.instant(key);
        overlay.classList.remove('app-alert-success', 'app-alert-error', 'app-alert-warning');
        if (type !== 'info') overlay.classList.add(`app-alert-${type}`);
        (overlay as HTMLElement).style.display = 'flex';
        this.updatePageScrollLock();
    }

    private closeAppAlert(): void {
        const overlay = document.getElementById('appAlertModal');
        if (overlay) (overlay as HTMLElement).style.display = 'none';
        this.updatePageScrollLock();
    }

    /** Sayfa stiline uyumlu onay kutusu (confirm yerine). Promise true = Tamam, false = İptal. */
    showConfirm(message: string): Promise<boolean> {
        return new Promise<boolean>((resolve) => {
            this.confirmResolve = resolve;
            const overlay = document.getElementById('appConfirmModal');
            const messageEl = document.getElementById('appConfirmMessage');
            if (!overlay || !messageEl) {
                resolve(false);
                return;
            }
            messageEl.textContent = message;
            (overlay as HTMLElement).style.display = 'flex';
            this.updatePageScrollLock();
        });
    }

    private closeAppConfirm(confirmed: boolean): void {
        if (this.confirmResolve) {
            this.confirmResolve(confirmed);
            this.confirmResolve = null;
        }
        const overlay = document.getElementById('appConfirmModal');
        if (overlay) (overlay as HTMLElement).style.display = 'none';
        this.updatePageScrollLock();
    }

    private setupAppDialogEvents(): void {
        const alertOk = document.getElementById('appAlertOkBtn');
        const alertClose = document.getElementById('appAlertCloseBtn');
        const alertOverlay = document.getElementById('appAlertModal');
        alertOk?.addEventListener('click', () => this.closeAppAlert());
        alertClose?.addEventListener('click', () => this.closeAppAlert());
        alertOverlay?.addEventListener('click', (e) => { if (e.target === alertOverlay) this.closeAppAlert(); });

        const confirmOk = document.getElementById('appConfirmOkBtn');
        const confirmCancel = document.getElementById('appConfirmCancelBtn');
        const confirmClose = document.getElementById('appConfirmCloseBtn');
        const confirmOverlay = document.getElementById('appConfirmModal');
        confirmOk?.addEventListener('click', () => this.closeAppConfirm(true));
        confirmCancel?.addEventListener('click', () => this.closeAppConfirm(false));
        confirmClose?.addEventListener('click', () => this.closeAppConfirm(false));
        confirmOverlay?.addEventListener('click', (e) => { if (e.target === confirmOverlay) this.closeAppConfirm(false); });

        const alertBox = document.querySelector('#appAlertModal .app-dialog-box') as HTMLElement | null;
        const confirmBox = document.querySelector('#appConfirmModal .app-dialog-box') as HTMLElement | null;
        if (alertBox) this.makeModalResizable(alertBox, { minWidth: 280, minHeight: 160 });
        if (confirmBox) this.makeModalResizable(confirmBox, { minWidth: 280, minHeight: 180 });
    }

    // Backup functions to save current state when modal opens
    private backupNoseConeState(): void {
        this.noseConeBackup = JSON.parse(JSON.stringify(this.noseCone));
    }

    private backupBodyComponentsState(): void {
        this.bodyComponentsBackup = JSON.parse(JSON.stringify(this.bodyComponents));
    }

    private backupInternalComponentsState(): void {
        this.internalComponentsBackup = JSON.parse(JSON.stringify(this.internalComponents));
    }

    private backupFinsState(): void {
        this.finsBackup = {
            finsList: JSON.parse(JSON.stringify(this.finsList)),
            activeFinIndex: this.activeFinIndex
        };
    }

    private backupEngineState(): void {
        this.engineBackup = JSON.parse(JSON.stringify(this.engine));
    }

    private backupLaunchConditionsState(): void {
        this.launchConditionsBackup = JSON.parse(JSON.stringify(this.launchConditions));
    }

    // Cancel functions to revert changes
    private cancelNoseConeChanges(): void {
        // Restore nose cone to backup values
        if (this.noseConeBackup) {
            this.noseCone = JSON.parse(JSON.stringify(this.noseConeBackup));
        }
        
        // Update UI with backup values
        this.updateNoseConeUI();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelBodyComponentsChanges(): void {
        // Restore body components to backup values
        if (this.bodyComponentsBackup.length > 0) {
            this.bodyComponents = JSON.parse(JSON.stringify(this.bodyComponentsBackup));
        }
        
        // Update UI
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelInternalComponentsChanges(): void {
        // Restore internal components to backup values
        if (this.internalComponentsBackup.length >= 0) {
            this.internalComponents = JSON.parse(JSON.stringify(this.internalComponentsBackup));
        }
        
        // Update UI
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelFinsChanges(): void {
        // Restore fins to backup values
        if (this.finsBackup) {
            this.finsList = JSON.parse(JSON.stringify(this.finsBackup.finsList));
            this.activeFinIndex = Math.min(Math.max(this.finsBackup.activeFinIndex, 0), this.finsList.length - 1);
            this.ensureActiveFin();
            this.refreshFinSelector();
        }
        
        // Update UI
        this.updateFinsUI();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelEngineChanges(): void {
        // Restore engine to backup values
        if (this.engineBackup) {
            this.engine = JSON.parse(JSON.stringify(this.engineBackup));
        }
        
        // Update UI
        this.updateEngineUI();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelLaunchConditionsChanges(): void {
        if (this.launchConditionsBackup) {
            this.launchConditions = JSON.parse(JSON.stringify(this.launchConditionsBackup));
        }
        this.updateLaunchConditionsUI();
        this.trajectoryResult = null;
        this.refreshTrajectorySimulationBindings();
        this.updateTotalRocketProperties();
    }

    // Cancel functions for individual component parameter modals
    private cancelEditingBodyComponentChanges(): void {
        if (!this.editingBodyComponentId) return;
        
        // If component is newly added, delete it instead of restoring
        if (this.isNewlyAddedBodyComponent) {
            this.removeBodyComponent(this.editingBodyComponentId.toString());
            this.isNewlyAddedBodyComponent = false;
            this.editingBodyComponentId = null;
            this.editingBodyComponentBackup = null;
            return;
        }
        
        if (!this.editingBodyComponentBackup) return;
        
        const component = this.bodyComponents.find(c => c.id === this.editingBodyComponentId);
        if (!component) return;
        
        // Restore component to backup values
        Object.assign(component, JSON.parse(JSON.stringify(this.editingBodyComponentBackup)));
        
        // Update UI
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelEditingInternalComponentChanges(): void {
        if (!this.editingInternalComponentId) return;
        
        // If component is newly added, delete it instead of restoring
        if (this.isNewlyAddedInternalComponent) {
            this.removeInternalComponent(this.editingInternalComponentId.toString());
            this.isNewlyAddedInternalComponent = false;
            this.editingInternalComponentId = null;
            this.editingInternalComponentBackup = null;
            return;
        }
        
        if (!this.editingInternalComponentBackup) return;
        
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        // Restore component to backup values
        Object.assign(component, JSON.parse(JSON.stringify(this.editingInternalComponentBackup)));
        
        // Update UI
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    private cancelEditingFinChanges(): void {
        if (!this.editingFinId) return;
        
        // If fin is newly added, delete it instead of restoring
        if (this.isNewlyAddedFin) {
            this.deleteFinById(this.editingFinId);
            this.isNewlyAddedFin = false;
            this.editingFinId = null;
            this.editingFinBackup = null;
            return;
        }
        
        if (!this.editingFinBackup) return;
        
        const fin = this.finsList.find(f => f.id === this.editingFinId);
        if (!fin) return;
        
        // Restore fin to backup values
        Object.assign(fin, JSON.parse(JSON.stringify(this.editingFinBackup)));
        
        // Update UI
        this.updateFinsUI();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // UI update functions for cancel operations
    private updateNoseConeUI(): void {
        const lengthInput = document.getElementById('noseConeLength') as HTMLInputElement;
        const diameterInput = document.getElementById('noseConeDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('noseConeWallThickness') as HTMLInputElement;
        const shapeSelect = document.getElementById('noseConeShape') as HTMLSelectElement;
        const tipRadiusInput = document.getElementById('noseConeTipRadius') as HTMLInputElement;
        const materialSelect = document.getElementById('noseConeMaterial') as HTMLSelectElement;
        const finishSelect = document.getElementById('noseConeFinish') as HTMLSelectElement;
        const shoulderEnabledInput = document.getElementById('noseConeShoulderEnabled') as HTMLInputElement;
        const shoulderLengthInput = document.getElementById('noseConeShoulderLength') as HTMLInputElement;
        const shoulderDiameterInput = document.getElementById('noseConeShoulderDiameter') as HTMLInputElement;
        const shoulderThicknessInput = document.getElementById('noseConeShoulderThickness') as HTMLInputElement;
        const aerodynamicInput = document.getElementById('noseConeAerodynamic') as HTMLInputElement;
        const internalStructureSelect = document.getElementById('noseConeInternalStructure') as HTMLSelectElement;
        const notesInput = document.getElementById('noseConeNotes') as HTMLTextAreaElement;

        if (lengthInput) lengthInput.value = this.noseCone.length.toString();
        if (diameterInput) diameterInput.value = this.noseCone.diameter.toString();
        if (wallThicknessInput) wallThicknessInput.value = this.noseCone.wallThickness.toString();
        if (shapeSelect) shapeSelect.value = this.noseCone.shape;
        if (tipRadiusInput) tipRadiusInput.value = this.noseCone.tipRadius.toString();
        if (materialSelect) materialSelect.value = this.noseCone.material;
        if (finishSelect) finishSelect.value = this.noseCone.finish;
        if (shoulderEnabledInput) shoulderEnabledInput.checked = this.noseCone.shoulderEnabled;
        if (shoulderLengthInput) shoulderLengthInput.value = this.noseCone.shoulderLength.toString();
        if (shoulderDiameterInput) shoulderDiameterInput.value = this.noseCone.shoulderDiameter.toString();
        if (shoulderThicknessInput) shoulderThicknessInput.value = this.noseCone.shoulderThickness.toString();
        if (aerodynamicInput) aerodynamicInput.checked = this.noseCone.aerodynamic;
        if (internalStructureSelect) internalStructureSelect.value = this.noseCone.internalStructure;
        if (notesInput) notesInput.value = this.noseCone.notes || '';
        this.refreshNoseConeColorControls();
    }

    private refreshNoseConeColorControls(): void {
        const checkbox = document.getElementById('noseConeUseDefaultColor') as HTMLInputElement | null;
        const hexInput = document.getElementById('noseConeColorHex') as HTMLInputElement | null;
        const wrapper = hexInput?.closest('.color-control') as HTMLElement | null;
        const displayColor = this.noseCone.useDefaultColor !== false
            ? this.getNoseConeDefaultColor()
            : (this.sanitizeHexColor(this.noseCone.customColor) || this.getNoseConeDefaultColor());
        if (checkbox) {
            checkbox.checked = this.noseCone.useDefaultColor !== false;
        }
        this.updateColorInputsState(wrapper, displayColor, this.noseCone.useDefaultColor !== false);
    }

    private updateFinsUI(): void {
        this.ensureActiveFin();
        this.refreshFinSelector();
        this.refreshFinParentSelection();

        const countInput = document.getElementById('finCount') as HTMLInputElement;
        const rootChordInput = document.getElementById('finRootChord') as HTMLInputElement;
        const tipChordInput = document.getElementById('finTipChord') as HTMLInputElement;
        const heightInput = document.getElementById('finHeight') as HTMLInputElement;
        const sweepLengthInput = document.getElementById('finSweepLength') as HTMLInputElement;
        const sweepAngleInput = document.getElementById('finSweepAngle') as HTMLInputElement;
        const thicknessInput = document.getElementById('finThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('finMaterial') as HTMLSelectElement;
        const typeSelect = document.getElementById('finType') as HTMLSelectElement;
        const crossSectionSelect = document.getElementById('finCrossSection') as HTMLSelectElement;
        const positionOffsetInput = document.getElementById('finPositionOffset') as HTMLInputElement;
        const positionOffsetValueInput = document.getElementById('finPositionOffsetValue') as HTMLInputElement;
        const customPositionOffsetInput = document.getElementById('customFinPositionOffset') as HTMLInputElement;
        const customPositionOffsetValueInput = document.getElementById('customFinPositionOffsetValue') as HTMLInputElement;
        const parentSelect = document.getElementById('finParentBodySelect') as HTMLSelectElement;
        const notesInput = document.getElementById('finNotes') as HTMLTextAreaElement;

        if (countInput) countInput.value = this.fins.count.toString();
        if (rootChordInput) {
            const rootChordInM = this.fins.rootChord / 100; // cm to m
            const convertedRootChord = this.convertLengthFromMKS(rootChordInM);
            rootChordInput.value = convertedRootChord.toFixed(2);
        }
        if (tipChordInput) {
            const tipChordInM = this.fins.tipChord / 100; // cm to m
            const convertedTipChord = this.convertLengthFromMKS(tipChordInM);
            tipChordInput.value = convertedTipChord.toFixed(2);
        }
        if (heightInput) {
            const heightInM = this.fins.height / 100; // cm to m
            const convertedHeight = this.convertLengthFromMKS(heightInM);
            heightInput.value = convertedHeight.toFixed(2);
        }
        if (sweepLengthInput) {
            const sweepLengthInM = this.fins.sweepLength / 100; // cm to m
            const convertedSweepLength = this.convertLengthFromMKS(sweepLengthInM);
            sweepLengthInput.value = convertedSweepLength.toFixed(2);
        }
        if (sweepAngleInput) sweepAngleInput.value = this.fins.sweepAngle.toString();
        if (thicknessInput) thicknessInput.value = this.fins.thickness.toString();
        if (materialSelect) materialSelect.value = this.fins.material;
        if (typeSelect) {
            typeSelect.value = this.fins.type;
            const isCustom = this.fins.type === 'custom';
            const isElliptical = this.fins.type === 'elliptical';
            const customControls = document.getElementById('custom-fin-controls');
            const dimensionInputs = document.getElementById('fin-dimension-inputs');
            const openFinDrawerBtnContainer = document.getElementById('openFinDrawerBtnContainer');
            if (customControls) {
                customControls.style.display = isCustom ? 'block' : 'none';
            }
            if (dimensionInputs) {
                dimensionInputs.style.display = isCustom ? 'none' : 'block';
            }
            if (openFinDrawerBtnContainer) {
                openFinDrawerBtnContainer.style.display = isCustom ? 'block' : 'none';
            }
            
            // Elliptical tip için sadece belirli alanları göster
            if (isElliptical) {
                // Gösterilecek alanlar: Root Chord, Height
                const rootChordGroup = document.getElementById('finRootChordGroup');
                const heightGroup = document.getElementById('finHeightGroup');
                // Gizlenecek alanlar: Tip Chord, Sweep Length, Sweep Angle, Position Offset
                const tipChordGroup = document.getElementById('finTipChordGroup');
                const sweepLengthGroup = document.getElementById('finSweepLengthGroup');
                const sweepAngleGroup = document.getElementById('finSweepAngleGroup');
                const positionOffsetGroup = document.getElementById('finPositionOffsetGroup');
                
                if (rootChordGroup) rootChordGroup.style.display = 'block';
                if (heightGroup) heightGroup.style.display = 'block';
                if (tipChordGroup) tipChordGroup.style.display = 'none';
                if (sweepLengthGroup) sweepLengthGroup.style.display = 'none';
                if (sweepAngleGroup) sweepAngleGroup.style.display = 'none';
                if (positionOffsetGroup) positionOffsetGroup.style.display = 'none';
            } else if (!isCustom) {
                // Trapezoidal tip için tüm alanları göster
                const rootChordGroup = document.getElementById('finRootChordGroup');
                const tipChordGroup = document.getElementById('finTipChordGroup');
                const heightGroup = document.getElementById('finHeightGroup');
                const sweepLengthGroup = document.getElementById('finSweepLengthGroup');
                const sweepAngleGroup = document.getElementById('finSweepAngleGroup');
                const positionOffsetGroup = document.getElementById('finPositionOffsetGroup');
                
                if (rootChordGroup) rootChordGroup.style.display = 'block';
                if (tipChordGroup) tipChordGroup.style.display = 'block';
                if (heightGroup) heightGroup.style.display = 'block';
                if (sweepLengthGroup) sweepLengthGroup.style.display = 'block';
                if (sweepAngleGroup) sweepAngleGroup.style.display = 'block';
                if (positionOffsetGroup) positionOffsetGroup.style.display = 'block';
            }
        }
        if (crossSectionSelect) crossSectionSelect.value = this.fins.crossSection;
        if (positionOffsetInput) {
            const positionOffsetInM = this.fins.positionOffset / 100; // cm to m
            const convertedPositionOffset = this.convertLengthFromMKS(positionOffsetInM);
            positionOffsetInput.value = convertedPositionOffset.toFixed(1);
        }
        if (positionOffsetValueInput) {
            const positionOffsetInM = this.fins.positionOffset / 100; // cm to m
            const convertedPositionOffset = this.convertLengthFromMKS(positionOffsetInM);
            positionOffsetValueInput.value = convertedPositionOffset.toFixed(1);
        }
        if (customPositionOffsetInput) {
            const positionOffsetInM = this.fins.positionOffset / 100; // cm to m
            const convertedPositionOffset = this.convertLengthFromMKS(positionOffsetInM);
            customPositionOffsetInput.value = convertedPositionOffset.toFixed(1);
        }
        if (customPositionOffsetValueInput) {
            const positionOffsetInM = this.fins.positionOffset / 100; // cm to m
            const convertedPositionOffset = this.convertLengthFromMKS(positionOffsetInM);
            customPositionOffsetValueInput.value = convertedPositionOffset.toFixed(1);
        }
        if (parentSelect && this.fins.parentBodyId != null) {
            parentSelect.value = this.fins.parentBodyId.toString();
        }
        if (notesInput) notesInput.value = this.fins.notes || '';
        this.refreshFinColorControls();
    }

    private refreshFinColorControls(): void {
        const checkbox = document.getElementById('finUseDefaultColor') as HTMLInputElement | null;
        const hexInput = document.getElementById('finColorHex') as HTMLInputElement | null;
        const wrapper = hexInput?.closest('.color-control') as HTMLElement | null;
        const displayColor = this.fins.useDefaultColor !== false
            ? this.getFinDefaultColor(this.fins)
            : (this.sanitizeHexColor(this.fins.customColor) || this.getFinDefaultColor(this.fins));
        if (checkbox) {
            checkbox.checked = this.fins.useDefaultColor !== false;
        }
        this.updateColorInputsState(wrapper, displayColor, this.fins.useDefaultColor !== false);
    }

    private updateEngineUI(): void {
        this.updateEngineModalInputs();
        const thrustInput = document.getElementById('engineThrust') as HTMLInputElement;
        const burnTimeInput = document.getElementById('engineBurnTime') as HTMLInputElement;
        const delayInput = document.getElementById('engineDelay') as HTMLInputElement;
        const notesInput = document.getElementById('engineNotes') as HTMLTextAreaElement;

        if (thrustInput) thrustInput.value = this.engine.thrust.toString();
        if (burnTimeInput) burnTimeInput.value = this.engine.burnTime.toString();
        if (delayInput) delayInput.value = this.engine.delay.toString();
        if (notesInput) notesInput.value = this.engine.notes || '';
        this.refreshEngineColorControls();
    }

    private refreshEngineColorControls(): void {
        const checkbox = document.getElementById('engineUseDefaultColor') as HTMLInputElement | null;
        const hexInput = document.getElementById('engineColorHex') as HTMLInputElement | null;
        const wrapper = hexInput?.closest('.color-control') as HTMLElement | null;
        const displayColor = this.engine.useDefaultColor !== false
            ? this.getEngineDefaultColor()
            : (this.sanitizeHexColor(this.engine.customColor) || this.getEngineDefaultColor());
        if (checkbox) {
            checkbox.checked = this.engine.useDefaultColor !== false;
        }
        this.updateColorInputsState(wrapper, displayColor, this.engine.useDefaultColor !== false);
    }

    private updateComponentStatus(boxId: string, statusId: string, configured: boolean): void {
        const box = document.getElementById(boxId);
        const status = document.getElementById(statusId);
        
        if (box && status) {
            if (configured) {
                box.classList.add('configured');
                status.textContent = this.translate.instant('designStudio.configured');
            } else {
                box.classList.remove('configured');
                status.textContent = this.translate.instant('designStudio.configure');
            }
        }
    }

    /** Re-apply Configure / Configured text in the current language (status nodes use textContent, not translate pipe). */
    private refreshComponentPanelStatusesFromDom(): void {
        const pairs: [string, string][] = [
            ['noseConeBox', 'noseConeStatus'],
            ['bodyComponentsBox', 'bodyComponentsStatus'],
            ['internalComponentsBox', 'internalComponentsStatus'],
            ['finsBox', 'finsStatus'],
            ['engineBox', 'engineStatus']
        ];
        for (const [boxId, statusId] of pairs) {
            const box = document.getElementById(boxId);
            if (box) {
                this.updateComponentStatus(boxId, statusId, box.classList.contains('configured'));
            }
        }
    }

    private makeModalDraggable(modalContent: HTMLElement): void {
        this.makeModalResizable(modalContent);

        if (modalContent.dataset.dragBound === '1') return;

        let isDragging = false;
        let currentX = 0;
        let currentY = 0;
        let initialX = 0;
        let initialY = 0;
        let xOffset = 0;
        let yOffset = 0;

        const header = modalContent.querySelector('.fin-modal-header') as HTMLElement;
        
        if (!header) return;

        if (typeof window !== 'undefined' && window.innerWidth <= 1100) {
            // Mobil/tablet: sürükleme yok; dikey hiza resetFinOverlayPosition / refreshOpenFinModalTransforms ile.
            return;
        }

        const initial = this.getInitialTransform(modalContent);
        const defaultBase = this.getModalDragBaseOffset();
        const baseX = initial.hasTransform ? initial.x : defaultBase.x;
        const baseY = initial.hasTransform ? initial.y : defaultBase.y;

        xOffset = baseX;
        yOffset = baseY;
        currentX = baseX;
        currentY = baseY;
        modalContent.style.transform = `translate(${xOffset}px, ${yOffset}px)`;

        header.addEventListener('mousedown', dragStart);
        document.addEventListener('mousemove', drag);
        document.addEventListener('mouseup', dragEnd);
        modalContent.dataset.dragBound = '1';

        function dragStart(e: MouseEvent): void {
            // Kapatma butonuna tıklandıysa sürükleme işlemini başlatma
            const target = e.target as HTMLElement;
            if (target.classList.contains('close-btn') || 
                target.closest('.close-btn') || 
                target.classList.contains('close') ||
                target.closest('.close')) {
                return;
            }

            initialX = e.clientX - xOffset;
            initialY = e.clientY - yOffset;

            if (e.target === header || header.contains(e.target as Node)) {
                isDragging = true;
                modalContent.classList.add('dragging');
            }
        }

        function drag(e: MouseEvent): void {
            if (isDragging) {
                e.preventDefault();
                currentX = e.clientX - initialX;
                currentY = e.clientY - initialY;

                xOffset = currentX;
                yOffset = currentY;

                modalContent.style.transform = `translate(${currentX}px, ${currentY}px)`;
            }
        }

        function dragEnd(): void {
            initialX = currentX;
            initialY = currentY;
            isDragging = false;
            modalContent.classList.remove('dragging');
        }
    }

    /** Tüm modal kutularına kenar/köşe yeniden boyutlandırmayı bağlar (DOM hazır olduktan sonra). */
    private initAllModalResizeHandles(): void {
        const selectors = [
            '.fin-modal > .fin-modal-content',
            '#appAlertModal .app-dialog-box',
            '#appConfirmModal .app-dialog-box'
        ];
        for (const selector of selectors) {
            document.querySelectorAll(selector).forEach((el) => {
                this.makeModalResizable(el as HTMLElement);
            });
        }
    }

    private readonly modalResizeEdgePx = 8;
    private readonly modalResizeCornerFallbackPx = 16;
    private readonly modalResizeRadiusCache = new WeakMap<HTMLElement, number>();

    /** Yuvarlak köşe yarıçapı kadar kare bölge = çapraz (nw/ne/sw/se) yeniden boyutlandırma. */
    private getModalCornerResizeZone(modalContent: HTMLElement, rect: DOMRect): number {
        const cached = this.modalResizeRadiusCache.get(modalContent);
        if (cached !== undefined) {
            return Math.min(cached, rect.width / 2, rect.height / 2);
        }

        const style = window.getComputedStyle(modalContent);
        const radii = [
            style.borderTopLeftRadius,
            style.borderTopRightRadius,
            style.borderBottomLeftRadius,
            style.borderBottomRightRadius
        ]
            .flatMap((value) => value.split(/\s+/))
            .map((value) => parseFloat(value))
            .filter((value) => Number.isFinite(value) && value > 0);

        const radius =
            radii.length > 0 ? Math.max(...radii) : this.modalResizeCornerFallbackPx;
        this.modalResizeRadiusCache.set(modalContent, radius);
        return Math.min(radius, rect.width / 2, rect.height / 2);
    }

    private getModalResizeDirection(modalContent: HTMLElement, clientX: number, clientY: number): string | null {
        const rect = modalContent.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
            return null;
        }

        const edge = this.modalResizeEdgePx;
        const cornerZone = this.getModalCornerResizeZone(modalContent, rect);

        if (x <= cornerZone && y <= cornerZone) return 'nw';
        if (x >= rect.width - cornerZone && y <= cornerZone) return 'ne';
        if (x <= cornerZone && y >= rect.height - cornerZone) return 'sw';
        if (x >= rect.width - cornerZone && y >= rect.height - cornerZone) return 'se';

        if (y <= edge) return 'n';
        if (y >= rect.height - edge) return 's';
        if (x <= edge) return 'w';
        if (x >= rect.width - edge) return 'e';
        return null;
    }

    private getModalResizeCursor(dir: string): string {
        const cursors: Record<string, string> = {
            n: 'ns-resize',
            s: 'ns-resize',
            e: 'ew-resize',
            w: 'ew-resize',
            ne: 'nesw-resize',
            nw: 'nwse-resize',
            se: 'nwse-resize',
            sw: 'nesw-resize'
        };
        return cursors[dir] ?? '';
    }

    /** Boyutlandırma bittiğinde arka plan tıklamasının modali kapatmasını engeller. */
    private suppressNextModalBackdropClick(modalContent: HTMLElement): void {
        const host = modalContent.closest(
            '.fin-modal, .app-dialog-overlay, .pdf-modal-overlay'
        ) as HTMLElement | null;
        if (!host) return;

        const block = (ev: Event): void => {
            ev.stopPropagation();
            ev.preventDefault();
        };
        host.addEventListener('click', block, true);
        host.addEventListener('mouseup', block, true);
        window.setTimeout(() => {
            host.removeEventListener('click', block, true);
            host.removeEventListener('mouseup', block, true);
        }, 250);
    }

    private setModalBoxSize(modalContent: HTMLElement, width: number, height: number): void {
        const pxW = `${Math.round(width)}px`;
        const pxH = `${Math.round(height)}px`;
        modalContent.style.setProperty('width', pxW, 'important');
        modalContent.style.setProperty('height', pxH, 'important');
        modalContent.style.setProperty('max-width', pxW, 'important');
        modalContent.style.setProperty('max-height', pxH, 'important');
    }

    private clampModalSize(
        width: number,
        height: number,
        minW: number,
        minH: number
    ): { width: number; height: number } {
        const pad = 24;
        const maxW = Math.max(minW, window.innerWidth - pad);
        const maxH = Math.max(minH, window.innerHeight - pad);
        return {
            width: Math.min(maxW, Math.max(minW, width)),
            height: Math.min(maxH, Math.max(minH, height))
        };
    }

    private makeModalResizable(
        modalContent: HTMLElement,
        options?: { minWidth?: number; minHeight?: number }
    ): void {
        if (modalContent.dataset.resizeBound === '2') return;

        modalContent.querySelectorAll('.modal-resize-handle, .modal-resize-handles, .modal-resize-hint').forEach((el) => el.remove());
        modalContent.classList.remove('modal-resizing');

        const minWidth = options?.minWidth ?? 280;
        const minHeight = options?.minHeight ?? 200;

        const updateCursor = (e: MouseEvent): void => {
            if (modalContent.classList.contains('modal-resizing')) return;
            const dir = this.getModalResizeDirection(modalContent, e.clientX, e.clientY);
            modalContent.style.cursor = dir ? this.getModalResizeCursor(dir) : '';
        };

        const clearCursor = (): void => {
            if (!modalContent.classList.contains('modal-resizing')) {
                modalContent.style.cursor = '';
            }
        };

        const startResize = (e: MouseEvent, dir: string): void => {
            e.preventDefault();
            e.stopPropagation();

            const rect = modalContent.getBoundingClientRect();
            const transform = this.getInitialTransform(modalContent);
            const startX = transform.x;
            const startY = transform.y;
            const startWidth = rect.width;
            const startHeight = rect.height;
            const startMouseX = e.clientX;
            const startMouseY = e.clientY;

            this.setModalBoxSize(modalContent, startWidth, startHeight);
            modalContent.classList.add('modal-resizing');
            document.body.style.cursor = this.getModalResizeCursor(dir);
            document.body.style.userSelect = 'none';

            const onMove = (ev: MouseEvent): void => {
                ev.preventDefault();
                const dx = ev.clientX - startMouseX;
                const dy = ev.clientY - startMouseY;

                let nextWidth = startWidth;
                let nextHeight = startHeight;
                let nextX = startX;
                let nextY = startY;

                if (dir.includes('e')) nextWidth = startWidth + dx;
                if (dir.includes('w')) {
                    nextWidth = startWidth - dx;
                    nextX = startX + dx;
                }
                if (dir.includes('s')) nextHeight = startHeight + dy;
                if (dir.includes('n')) {
                    nextHeight = startHeight - dy;
                    nextY = startY + dy;
                }

                const clamped = this.clampModalSize(nextWidth, nextHeight, minWidth, minHeight);
                if (dir.includes('w')) {
                    nextX = startX + (startWidth - clamped.width);
                }
                if (dir.includes('n')) {
                    nextY = startY + (startHeight - clamped.height);
                }

                this.setModalBoxSize(modalContent, clamped.width, clamped.height);
                modalContent.style.transform = `translate(${nextX}px, ${nextY}px)`;
            };

            const onUp = (ev: MouseEvent): void => {
                ev.preventDefault();
                ev.stopPropagation();
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                modalContent.classList.remove('modal-resizing');
                document.body.style.cursor = '';
                document.body.style.userSelect = '';
                clearCursor();
                this.suppressNextModalBackdropClick(modalContent);
                window.dispatchEvent(new Event('resize'));
            };

            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        };

        modalContent.addEventListener('mousemove', updateCursor);
        modalContent.addEventListener('mouseleave', clearCursor);

        modalContent.addEventListener('mousedown', (e: MouseEvent) => {
            const dir = this.getModalResizeDirection(modalContent, e.clientX, e.clientY);
            if (!dir) return;
            startResize(e, dir);
        });

        modalContent.classList.add('modal-resizable');
        this.modalResizeRadiusCache.delete(modalContent);
        modalContent.dataset.resizeBound = '2';
    }

    private getInitialTransform(element: HTMLElement): { x: number; y: number; hasTransform: boolean } {
        const style = window.getComputedStyle(element);
        const transform = style.transform;

        if (transform && transform !== 'none') {
            const MatrixCtor = (window as any).DOMMatrixReadOnly || (window as any).DOMMatrix;
            try {
                if (MatrixCtor) {
                    const matrix = new MatrixCtor(transform);
                    return { x: matrix.m41, y: matrix.m42, hasTransform: true };
                }
                const match = transform.match(/matrix\(([^)]+)\)/);
                if (match && match[1]) {
                    const values = match[1].split(',').map((value) => parseFloat(value.trim()));
                    if (values.length === 6) {
                        return { x: values[4], y: values[5], hasTransform: true };
                    }
                }
            } catch (err) {
                console.warn('Unable to parse transform matrix', err);
            }
        }

        return { x: 0, y: 0, hasTransform: false };
    }

    private setupCustomMaterialModalEvents(): void {
        const closeBtn = document.getElementById('closeCustomMaterialModalBtn');
        const saveBtn = document.getElementById('saveCustomMaterialBtn');
        const cancelBtn = document.getElementById('cancelCustomMaterialBtn');
        const modal = document.getElementById('customMaterialModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeCustomMaterialModal();
            };
        }
        if (saveBtn) {
            saveBtn.onclick = () => this.saveCustomMaterial();
        }
        if (cancelBtn) {
            cancelBtn.onclick = (e) => {
                e.stopPropagation();
                this.closeCustomMaterialModal();
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeCustomMaterialModal();
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    // Tree helper methods
    hasChildren(node: ComponentTreeNode): boolean {
        return !!(node.children && node.children.length > 0);
    }

    isExpanded(nodeId: string): boolean {
        return this.expandedNodes.has(nodeId);
    }

    toggleNode(nodeId: string): void {
        if (this.expandedNodes.has(nodeId)) {
            this.expandedNodes.delete(nodeId);
            this.collapsedNodes.add(nodeId);
        } else {
            this.expandedNodes.add(nodeId);
            this.collapsedNodes.delete(nodeId);
        }
    }

    private getNodeKey(node: ComponentTreeNode): string {
        return node.treeId;
    }

    toggleActionMenu(node: ComponentTreeNode, event?: Event): void {
        event?.stopPropagation();
        const key = this.getNodeKey(node);
        this.actionMenuNodeId = this.actionMenuNodeId === key ? null : key;
    }

    isNonDeletable(node: ComponentTreeNode): boolean {
        return node.type === 'noseCone' || node.type === 'engine';
    }

    isActionMenuOpen(node: ComponentTreeNode): boolean {
        return this.actionMenuNodeId === this.getNodeKey(node);
    }

    @HostListener('document:click')
    closeActionMenu(): void {
        this.actionMenuNodeId = null;
    }

    // Build component tree from current components
    private buildComponentTree(): ComponentTreeNode[] {
        const treeData: ComponentTreeNode[] = [];
        
        // Add nose cone if exists
        if (this.noseCone) {
            treeData.push({
                treeId: 'noseCone',
                name: this.noseCone.treeLabel?.trim() || this.translate.instant('designStudio.noseConeDefault'),
                type: 'noseCone',
                component: this.noseCone
            });
        }
        
        // Add body components directly with their internal components as children
        if (this.bodyComponents.length > 0) {
            // Seçilen gövde tüpünü bul (veya son gövde tüpünü varsayılan olarak kullan)
            let selectedBodyTube = null;
            if (this.engine && this.engine.parentBodyId) {
                selectedBodyTube = this.bodyComponents.find(comp => comp.id === this.engine.parentBodyId && comp.type === 'bodyTube');
            }
            if (!selectedBodyTube) {
                const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
                selectedBodyTube = bodyTubes.length > 0 ? bodyTubes[bodyTubes.length - 1] : null;
            }
            
            // Ters sırada render et: en uzak olan üstte, en yakın olan altta (renderBodyComponents ile aynı)
            for (let i = this.bodyComponents.length - 1; i >= 0; i--) {
                const component = this.bodyComponents[i];
                
                // Gövde ve geçişlerin kendi aralarında numaralandırılması (createComponentElement ile aynı)
                let componentNumber: number;
                let componentType: string;
                
                if (component.type === 'bodyTube') {
                    componentType = this.translate.instant('designStudio.bodyTube');
                    // Sadece gövde tüplerini say
                    const bodyTubes = this.bodyComponents.filter(comp => comp.type === 'bodyTube');
                    const currentBodyTubeIndex = bodyTubes.findIndex(comp => comp.id === component.id);
                    componentNumber = bodyTubes.length - currentBodyTubeIndex;
                } else {
                    componentType = this.translate.instant('designStudio.transition');
                    // Sadece geçişleri say
                    const transitions = this.bodyComponents.filter(comp => comp.type === 'transition');
                    const currentTransitionIndex = transitions.findIndex(comp => comp.id === component.id);
                    componentNumber = transitions.length - currentTransitionIndex;
                }
                
                // Bu gövde bileşenine ait iç bileşenleri bul
                const internalChildren: ComponentTreeNode[] = this.internalComponents
                    .filter(internalComp => internalComp.parentId === component.id)
                    .map(internalComp => {
                        const fallback = this.internalComponentDefaultLabel(internalComp.type);
                        const displayName =
                            internalComp.treeLabel?.trim() ||
                            (internalComp.type === 'avionicsPart' && internalComp.name?.trim()) ||
                            fallback;

                        return {
                            treeId: `internal-${internalComp.id}`,
                            name: displayName,
                            type: internalComp.type,
                            id: internalComp.id,
                            component: internalComp
                        };
                    });
                
                const bodyNode: ComponentTreeNode = {
                    treeId: `body-${component.id}`,
                    name: component.treeLabel?.trim() || `${componentType} #${componentNumber}`,
                    type: component.type,
                    id: component.id,
                    component: component
                };

                const children: ComponentTreeNode[] = [...internalChildren];

                // Kanatları doğru ebeveyn gövdeye ekle
                if (this.finsList.length > 0) {
                    this.finsList.forEach((fin, finIndex) => {
                        const parentMatches = fin.parentBodyId === component.id;
                        const shouldAttachToThisBody = parentMatches || (fin.parentBodyId == null && i === 0);
                        if (shouldAttachToThisBody) {
                            const finDefault = this.finSetDefaultName(finIndex + 1);
                            const finDisplay = fin.name?.trim() ? fin.name.trim() : finDefault;
                            children.push({
                                treeId: `fins-${fin.id}`,
                                name: finDisplay,
                                type: 'fins',
                                id: fin.id,
                                component: fin
                            });
                        }
                    });
                }

                // Motoru seçilen gövde tüpüne ekle (geçiş bileşenine değil)
                if (this.engine && selectedBodyTube && component.id === selectedBodyTube.id) {
                    children.push({
                        treeId: `engine-${selectedBodyTube.id}`,
                        name: this.engine.treeLabel?.trim() || this.translate.instant('designStudio.engineDefault'),
                        type: 'engine',
                        component: this.engine
                    });
                }

                if (children.length > 0) {
                    bodyNode.children = children;
                }
                
                treeData.push(bodyNode);
            }
        }
        
        return treeData;
    }

    // Update component tree
    private updateComponentTree(): void {
        this.componentTreeData = this.buildComponentTree();
        this.ensureDefaultExpansion(this.componentTreeData);
        this.refreshFinSelector();
        this.refreshFinParentSelection();
    }

    private ensureDefaultExpansion(nodes: ComponentTreeNode[]): void {
        const activeNodeIds = new Set<string>();

        const traverse = (node: ComponentTreeNode): void => {
            if (!node.treeId) {
                return;
            }

            activeNodeIds.add(node.treeId);

            if (this.hasChildren(node)) {
                if (!this.collapsedNodes.has(node.treeId)) {
                    this.expandedNodes.add(node.treeId);
                }

                node.children?.forEach(child => traverse(child));
            }
        };

        nodes.forEach(node => traverse(node));

        // Remove stale ids from tracking sets
        this.expandedNodes.forEach(id => {
            if (!activeNodeIds.has(id)) {
                this.expandedNodes.delete(id);
            }
        });

        this.collapsedNodes.forEach(id => {
            if (!activeNodeIds.has(id)) {
                this.collapsedNodes.delete(id);
            }
        });
    }

    // Handle component selection from tree
    onComponentSelect(node: ComponentTreeNode): void {
        if (!node.component) return;
        
        switch (node.type) {
            case 'noseCone':
                this.openNoseConeModal();
                break;
            case 'internalComponents':
                this.openInternalComponentsModal();
                break;
            case 'fins':
                if (node.component?.id) {
                    this.setActiveFinById(node.component.id);
                    this.openFinParameterModal(node.component.id);
                } else {
                    this.openFinsModal();
                }
                break;
            case 'engine':
                this.openEngineModal();
                break;
            case 'bodyTube':
                // Open body tube parameter modal
                if (node.component?.id) {
                    this.openBodyTubeParameterModal(node.component.id);
                }
                break;
            case 'transition':
                // Open transition parameter modal
                if (node.component?.id) {
                    this.openTransitionParameterModal(node.component.id);
                }
                break;
            case 'innerTube':
                if (node.component?.id) {
                    this.openInnerTubeParameterModal(node.component.id);
                }
                break;
            case 'bulkhead':
                if (node.component?.id) {
                    this.openBulkheadParameterModal(node.component.id);
                }
                break;
            case 'engineBlock':
                if (node.component?.id) {
                    this.openEngineBlockParameterModal(node.component.id);
                }
                break;
            case 'parachute':
                if (node.component?.id) {
                    this.openParachuteParameterModal(node.component.id);
                }
                break;
            case 'massComponent':
                if (node.component?.id) {
                    this.openMassComponentParameterModal(node.component.id);
                }
                break;
            case 'shockCord':
                if (node.component?.id) {
                    this.openShockCordParameterModal(node.component.id);
                }
                break;
            case 'avionicsPart':
                if (node.component?.id) {
                    this.openAvionicsPartParameterModal(node.component.id);
                }
                break;
            default:
                // Handle individual components
                if (node.component && node.id) {
                    this.editComponent(node.component, node.type);
                }
                break;
        }
    }

    hasCopiedComponent(): boolean {
        return !!(this.copiedComponentNode && this.copiedComponentNode.component);
    }

    copyComponent(node: ComponentTreeNode, event?: Event): void {
        event?.stopPropagation();
        if (!node.component) {
            return;
        }

        this.copiedComponentNode = {
            ...node,
            component: JSON.parse(JSON.stringify(node.component))
        };
        this.actionMenuNodeId = null;
    }

    pasteComponent(targetNode: ComponentTreeNode, event?: Event): void {
        event?.stopPropagation();

        if (!this.copiedComponentNode || !this.copiedComponentNode.component) {
            return;
        }

        if (!this.canPasteTo(targetNode)) {
            this.actionMenuNodeId = null;
            return;
        }

        const clonedComponent = JSON.parse(JSON.stringify(this.copiedComponentNode.component));
        clonedComponent.id = Date.now() + Math.floor(Math.random() * 1000);

        switch (this.copiedComponentNode.type) {
            case 'bodyTube':
            case 'transition':
                if (targetNode.type !== 'bodyTube' && targetNode.type !== 'transition') {
                    this.showAlert('Bu kopya yalnızca bir gövde bileşenine yapıştırılabilir.', 'warning');
                    this.actionMenuNodeId = null;
                    return;
                }
                if (clonedComponent.componentNumber) {
                    delete clonedComponent.componentNumber;
                }
                this.insertBodyComponentClone(targetNode, clonedComponent);
                break;
            case 'fins':
                if (targetNode.type !== 'fins') {
                    this.showAlert('Kanat kopyası yalnızca bir kanat öğesine yapıştırılabilir.', 'warning');
                    this.actionMenuNodeId = null;
                    return;
                }
                this.insertFinClone(targetNode, clonedComponent);
                break;
            default:
                this.insertInternalComponentClone(targetNode, clonedComponent);
                break;
        }

        this.actionMenuNodeId = null;
    }

    pasteGlobal(event?: Event): void {
        event?.stopPropagation();

        if (!this.copiedComponentNode || !this.copiedComponentNode.component) {
            return;
        }

        const clonedComponent = JSON.parse(JSON.stringify(this.copiedComponentNode.component));
        clonedComponent.id = Date.now() + Math.floor(Math.random() * 1000);

        switch (this.copiedComponentNode.type) {
            case 'noseCone':
                this.applyNoseConePaste(clonedComponent);
                break;
            case 'bodyTube':
            case 'transition':
                if (clonedComponent.componentNumber) {
                    delete clonedComponent.componentNumber;
                }
                this.insertBodyComponentCloneGlobal(clonedComponent);
                break;
            case 'fins':
                this.insertFinCloneGlobal(clonedComponent);
                break;
            case 'engine':
                this.applyEnginePaste(clonedComponent);
                break;
            default:
                this.insertInternalComponentCloneGlobal(clonedComponent);
                break;
        }
    }

    canPasteTo = (targetNode: ComponentTreeNode): boolean => {
        if (!this.copiedComponentNode) {
            return false;
        }

        const sourceType = this.copiedComponentNode.type;
        const internalTypes = [
            'innerTube',
            'bulkhead',
            'engineBlock',
            'parachute',
            'shockCord',
            'massComponent',
            'avionicsPart'
        ];

        if (sourceType === 'fins') {
            return targetNode.type === 'fins';
        }

        if (sourceType === 'bodyTube' || sourceType === 'transition') {
            return targetNode.type === 'bodyTube' || targetNode.type === 'transition';
        }

        if (internalTypes.includes(sourceType)) {
            return (
                targetNode.type === 'bodyTube' ||
                targetNode.type === 'transition' ||
                internalTypes.includes(targetNode.type)
            );
        }

        return false;
    }

    openEditFromTree(node: ComponentTreeNode, event?: Event): void {
        event?.stopPropagation();
        this.actionMenuNodeId = null;
        this.onComponentSelect(node);
    }

    private insertBodyComponentCloneGlobal(clonedComponent: any): void {
        const sourceId = this.copiedComponentNode?.component?.id;
        const sourceIndex = sourceId ? this.bodyComponents.findIndex(comp => comp.id === sourceId) : -1;
        const insertIndex = sourceIndex >= 0 ? sourceIndex + 1 : this.bodyComponents.length;

        this.bodyComponents.splice(insertIndex, 0, clonedComponent);
        this.assignComponentNumbers();
        this.syncComponentsArray();
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateAllBodyComponents();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    private insertFinCloneGlobal(clonedComponent: any): void {
        const sourceId = this.copiedComponentNode?.component?.id;
        clonedComponent.name = clonedComponent.name ? `${clonedComponent.name} Kopya` : 'Kanat Kopya';

        const sourceIndex = sourceId ? this.finsList.findIndex(fin => fin.id === sourceId) : -1;
        const insertIndex = sourceIndex >= 0 ? sourceIndex + 1 : this.finsList.length;
        this.finsList.splice(insertIndex, 0, clonedComponent);

        this.activeFinIndex = insertIndex;
        this.fins = this.finsList[this.activeFinIndex];

        this.syncComponentsArray();
        this.refreshFinSelector();
        this.refreshFinParentSelection();
        this.updateFinsUI();
        this.updateFinsProperties();
        this.updateComponentTree();
        this.draw();
    }

    private insertInternalComponentCloneGlobal(clonedComponent: any): void {
        const preferredParentId = this.copiedComponentNode?.component?.parentId;
        let parentBody = this.bodyComponents.find(body => body.id === preferredParentId) || this.getDefaultBodyTube();

        if (!parentBody) {
            this.showAlert('Önce bir gövde bileşeni eklemelisiniz.', 'warning');
            return;
        }

        clonedComponent.parentId = parentBody.id;

        if (typeof clonedComponent.positionFromTop === 'number') {
            clonedComponent.positionFromTop = this.calculateAutoPosition(parentBody.id);
        }

        this.internalComponents.push(clonedComponent);
        this.syncComponentsArray();
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    private applyNoseConePaste(clonedComponent: any): void {
        const { type, ...rest } = clonedComponent;
        this.noseCone = { ...this.noseCone, ...rest, type: 'noseCone' };
        this.syncComponentsArray();
        this.updateRocketInfo();
        this.updateNoseConeProperties();
        this.refreshNoseConeColorControls();
        this.updateComponentTree();
        this.draw();
    }

    private applyEnginePaste(clonedComponent: any): void {
        const { type, ...rest } = clonedComponent;
        this.engine = { ...this.engine, ...rest, type: 'engine' };
        this.syncComponentsArray();
        this.updateEngineProperties();
        this.updateRocketInfo();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    private insertBodyComponentClone(targetNode: ComponentTreeNode, clonedComponent: any): void {
        const targetIndex = this.bodyComponents.findIndex(comp => comp.id === targetNode.component?.id);
        const insertIndex = targetIndex >= 0 ? targetIndex + 1 : this.bodyComponents.length;
        this.bodyComponents.splice(insertIndex, 0, clonedComponent);

        this.assignComponentNumbers();
        this.syncComponentsArray();
        this.renderBodyComponents();
        this.renderComponentList();
        this.updateRocketInfo();
        this.updateAllBodyComponents();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    private insertFinClone(targetNode: ComponentTreeNode, clonedComponent: any): void {
        clonedComponent.name = clonedComponent.name ? `${clonedComponent.name} Kopya` : `${targetNode.name} Kopya`;

        const finIndex = this.finsList.findIndex(fin => fin.id === targetNode.component?.id);
        const insertIndex = finIndex >= 0 ? finIndex + 1 : this.finsList.length;
        this.finsList.splice(insertIndex, 0, clonedComponent);

        this.activeFinIndex = insertIndex;
        this.fins = this.finsList[this.activeFinIndex];

        this.syncComponentsArray();
        this.refreshFinSelector();
        this.refreshFinParentSelection();
        this.updateFinsUI();
        this.updateFinsProperties();
        this.updateComponentTree();
        this.draw();
    }

    private insertInternalComponentClone(targetNode: ComponentTreeNode, clonedComponent: any): void {
        const parentId = (targetNode.type === 'bodyTube' || targetNode.type === 'transition')
            ? targetNode.component?.id
            : targetNode.component?.parentId;

        if (!parentId) {
            this.showAlert('Geçerli bir gövde seçmeden iç bileşen yapıştırılamaz.', 'warning');
            return;
        }

        clonedComponent.parentId = parentId;

        if (typeof clonedComponent.positionFromTop === 'number') {
            clonedComponent.positionFromTop = this.calculateAutoPosition(parentId);
        }

        this.internalComponents.push(clonedComponent);
        this.syncComponentsArray();
        this.renderInternalComponents();
        this.renderComponentList();
        this.updateTotalRocketProperties();
        this.updateComponentTree();
        this.draw();
    }

    // Handle component deletion from tree
    onComponentDelete(node: ComponentTreeNode): void {
        if (!node.component || !node.id) return;
        
        this.showConfirm(this.translate.instant('designStudio.appDialog.deleteComponentConfirm', { name: node.name })).then(confirmed => {
            if (!confirmed) return;
            let componentDeleted = false;
            switch (node.type) {
                case 'noseCone':
                    this.showAlert('Burun konisi silinemez; parametrelerini yapıştırarak güncelleyebilirsiniz.', 'info');
                    break;
                case 'bodyTube':
                case 'transition':
                    this.deleteBodyComponent(node.id);
                    componentDeleted = true;
                    break;
                case 'fins':
                    this.deleteFinById(node.id);
                    componentDeleted = true;
                    break;
                case 'engine':
                    this.showAlert('Motor silinemez; parametrelerini yapıştırarak güncelleyebilirsiniz.', 'info');
                    break;
                case 'innerTube':
                case 'bulkhead':
                case 'engineBlock':
                case 'parachute':
            case 'massComponent':
        case 'shockCord':
            case 'avionicsPart':
                    this.deleteInternalComponent(node.id);
                    componentDeleted = true;
                    break;
            }
            this.updateComponentTree();
            if (componentDeleted) {
                this.updateTotalRocketProperties();
            }
            this.draw();
        });
    }

    // Edit specific component
    private editComponent(component: any, type: string): void {
        // This method can be expanded to open specific component modals
        // with pre-filled data for editing
        console.log('Editing component:', component, type);
    }

    // Delete body component
    private deleteBodyComponent(id: number): void {
        this.bodyComponents = this.bodyComponents.filter(comp => comp.id !== id);
    }

    // Delete internal component
    private deleteInternalComponent(id: number): void {
        this.internalComponents = this.internalComponents.filter(comp => comp.id !== id);
    }

    // Track by function for ngFor
    trackByNode(index: number, node: ComponentTreeNode): string {
        return node.treeId;
    }

    canRenameTreeNode(node: ComponentTreeNode): boolean {
        return !!node.component;
    }

    startTreeRename(node: ComponentTreeNode, event?: Event): void {
        event?.stopPropagation();
        event?.preventDefault();
        this.actionMenuNodeId = null;
        if (!node.component || !node.treeId) {
            return;
        }
        this.treeRenamingId = node.treeId;
        this.treeRenameValue = node.name;
        setTimeout(() => {
            const el = document.getElementById('tree-node-rename-input') as HTMLInputElement | null;
            el?.focus();
            el?.select();
        }, 0);
    }

    onTreeRenameInput(ev: Event): void {
        const t = ev.target as HTMLInputElement;
        this.treeRenameValue = t.value;
    }

    onTreeRenameBlur(): void {
        if (this.treeRenameSkipBlur) {
            return;
        }
        if (!this.treeRenamingId) {
            return;
        }
        this.applyTreeLabelFromRename(this.treeRenamingId, this.treeRenameValue);
        this.treeRenamingId = null;
        this.treeRenameValue = '';
        this.updateComponentTree();
    }

    onTreeRenameKeydown(ev: KeyboardEvent): void {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            this.treeRenameSkipBlur = true;
            this.treeRenamingId = null;
            this.treeRenameValue = '';
            setTimeout(() => {
                this.treeRenameSkipBlur = false;
            }, 0);
            return;
        }
        if (ev.key === 'Enter') {
            ev.preventDefault();
            (ev.target as HTMLInputElement).blur();
        }
    }

    private applyTreeLabelFromRename(treeId: string, raw: string): void {
        const value = raw.trim();
        if (treeId === 'noseCone' && this.noseCone) {
            if (value) {
                this.noseCone.treeLabel = value;
            } else {
                delete this.noseCone.treeLabel;
            }
            return;
        }
        if (treeId.startsWith('body-')) {
            const id = Number(treeId.slice(5));
            const c = this.bodyComponents.find(x => x.id === id);
            if (!c) {
                return;
            }
            if (value) {
                c.treeLabel = value;
            } else {
                delete c.treeLabel;
            }
            return;
        }
        if (treeId.startsWith('internal-')) {
            const id = Number(treeId.slice(9));
            const c = this.internalComponents.find(x => x.id === id);
            if (!c) {
                return;
            }
            if (value) {
                c.treeLabel = value;
            } else {
                delete c.treeLabel;
            }
            return;
        }
        if (treeId.startsWith('fins-')) {
            const id = Number(treeId.slice(5));
            const f = this.finsList.find(x => x.id === id);
            if (!f) {
                return;
            }
            const idx = this.finsList.indexOf(f);
            f.name = value || this.finSetDefaultName(idx + 1);
            this.refreshFinSelector();
            return;
        }
        if (treeId.startsWith('engine-') && this.engine) {
            if (value) {
                this.engine.treeLabel = value;
            } else {
                delete this.engine.treeLabel;
            }
        }
    }

    canDragTreeNode(node: ComponentTreeNode): boolean {
        if (!node?.component) {
            return false;
        }
        if (node.type === 'noseCone' || node.type === 'engine') {
            return false;
        }
        if (node.type === 'bodyTube' || node.type === 'transition') {
            return true;
        }
        if (this.treeInternalDragTypes.includes(node.type as any)) {
            return true;
        }
        return node.type === 'fins';
    }

    onTreeDragStart(ev: DragEvent, node: ComponentTreeNode): void {
        if (!this.canDragTreeNode(node)) {
            ev.preventDefault();
            return;
        }
        ev.stopPropagation();
        this.treeDragSource = node;
        this.actionMenuNodeId = null;
        ev.dataTransfer?.setData('text/plain', node.treeId);
        ev.dataTransfer!.effectAllowed = 'move';
    }

    onTreeDragEnd(): void {
        this.treeDragSource = null;
        this.treeDragOverId = null;
    }

    onTreeDragOver(ev: DragEvent, target: ComponentTreeNode): void {
        if (!this.treeDragSource || this.treeDragSource.treeId === target.treeId) {
            return;
        }
        if (!this.canDropTreeNode(this.treeDragSource, target)) {
            return;
        }
        ev.preventDefault();
        ev.dataTransfer!.dropEffect = 'move';
        this.treeDragOverId = target.treeId;
    }

    onTreeDragLeave(ev: DragEvent, target: ComponentTreeNode): void {
        const related = ev.relatedTarget as Node | null;
        if (related && (ev.currentTarget as HTMLElement).contains(related)) {
            return;
        }
        if (this.treeDragOverId === target.treeId) {
            this.treeDragOverId = null;
        }
    }

    onTreeDrop(ev: DragEvent, target: ComponentTreeNode): void {
        ev.preventDefault();
        ev.stopPropagation();
        const src = this.treeDragSource;
        this.treeDragOverId = null;
        if (!src || !this.canDropTreeNode(src, target)) {
            return;
        }
        this.applyTreeReorder(src, target);
        this.treeDragSource = null;
    }

    canDropTreeNode(source: ComponentTreeNode, target: ComponentTreeNode): boolean {
        if (!source?.component || !target?.component) {
            return false;
        }
        if (source.treeId === target.treeId) {
            return false;
        }
        if (target.type === 'engine') {
            return false;
        }
        if (source.type === 'bodyTube' || source.type === 'transition') {
            if (target.type === 'noseCone') {
                return true;
            }
            return target.type === 'bodyTube' || target.type === 'transition';
        }
        if (this.treeInternalDragTypes.includes(source.type as any)) {
            if (target.type === 'bodyTube' || target.type === 'transition') {
                return target.id !== source.component.parentId;
            }
            if (this.treeInternalDragTypes.includes(target.type as any)) {
                return true;
            }
            return false;
        }
        if (source.type === 'fins') {
            if (target.type === 'bodyTube' || target.type === 'transition') {
                return this.resolveFinParentBodyId(source.component) !== target.id;
            }
            if (target.type === 'fins') {
                return true;
            }
            return false;
        }
        return false;
    }

    private resolveFinParentBodyId(fin: Fins): number | null {
        if (fin.parentBodyId != null) {
            return fin.parentBodyId;
        }
        const tail = this.bodyComponents[0];
        return tail ? tail.id : null;
    }

    private getBodyVisualOrderIds(): number[] {
        return this.bodyComponents.map(c => c.id).reverse();
    }

    private applyBodyVisualOrder(visualNoseToTailIds: number[]): void {
        if (visualNoseToTailIds.length !== this.bodyComponents.length) {
            return;
        }
        const byId = new Map(this.bodyComponents.map(c => [c.id, c]));
        const L = visualNoseToTailIds.length;
        this.bodyComponents = Array.from({ length: L }, (_, i) => byId.get(visualNoseToTailIds[L - 1 - i])!);
    }

    private getInternalIdsInDisplayOrder(parentId: number): number[] {
        return this.internalComponents.filter(c => c.parentId === parentId).map(c => c.id);
    }

    private replaceBlockInList<T>(list: T[], inBlock: (t: T) => boolean, newBlock: T[]): T[] {
        const out: T[] = [];
        let done = false;
        for (const item of list) {
            if (!inBlock(item)) {
                out.push(item);
                continue;
            }
            if (!done) {
                out.push(...newBlock);
                done = true;
            }
        }
        return out;
    }

    private applyInternalOrder(parentId: number, newOrderIds: number[]): void {
        const byId = new Map(this.internalComponents.map(c => [c.id, c]));
        const newBlock = newOrderIds.map(id => byId.get(id)!).filter(Boolean);
        if (newBlock.length === 0) {
            return;
        }
        this.internalComponents = this.replaceBlockInList(
            this.internalComponents,
            c => (c as any).parentId === parentId,
            newBlock
        );
        let pos = 0;
        for (const comp of newBlock) {
            (comp as any).positionFromTop = pos;
            pos += this.getComponentLength(comp);
        }
    }

    /** Aynı gövde/geçiş altındaki iç bileşenlerin positionFromTop değerlerini sıraya göre yeniden paketle */
    private repackInternalPositionsForParent(parentId: number): void {
        const ordered = this.internalComponents.filter(c => c.parentId === parentId);
        let pos = 0;
        for (const c of ordered) {
            c.positionFromTop = pos;
            pos += this.getComponentLength(c);
        }
    }

    /**
     * İç bileşeni başka bir gövde tüpüne / geçişe taşı.
     * insertBeforeInternalId: yeni ebeveyndeki hangi iç bileşenin önüne (aynı ebeveyn); null = listenin sonuna.
     */
    private reparentInternalToParent(
        internalId: number,
        newParentId: number,
        insertBeforeInternalId: number | null
    ): void {
        const comp = this.internalComponents.find(c => c.id === internalId);
        if (!comp) {
            return;
        }
        const oldParentId = comp.parentId;
        comp.parentId = newParentId;

        const rest = this.internalComponents.filter(c => c.id !== internalId);
        let insertAt = rest.length;
        if (insertBeforeInternalId != null) {
            const j = rest.findIndex(c => c.id === insertBeforeInternalId);
            if (j >= 0) {
                insertAt = j;
            }
        } else {
            let last = -1;
            for (let i = 0; i < rest.length; i++) {
                if (rest[i].parentId === newParentId) {
                    last = i;
                }
            }
            insertAt = last >= 0 ? last + 1 : rest.length;
        }
        rest.splice(insertAt, 0, comp);
        this.internalComponents = rest;

        this.repackInternalPositionsForParent(oldParentId);
        this.repackInternalPositionsForParent(newParentId);
    }

    /** Kanat setini başka bir gövde/geçişe taşı; insertBeforeFinId null ise hedef gövdedeki son kanattan sonra. */
    private reparentFinToParent(fin: Fins, newParentId: number, insertBeforeFinId: number | null): void {
        fin.parentBodyId = newParentId;
        const fromIdx = this.finsList.findIndex(f => f.id === fin.id);
        if (fromIdx < 0) {
            return;
        }
        this.finsList.splice(fromIdx, 1);

        let insertAt = this.finsList.length;
        if (insertBeforeFinId != null) {
            const j = this.finsList.findIndex(f => f.id === insertBeforeFinId);
            if (j >= 0) {
                insertAt = j;
            }
        } else {
            let last = -1;
            for (let i = 0; i < this.finsList.length; i++) {
                if (this.resolveFinParentBodyId(this.finsList[i]) === newParentId) {
                    last = i;
                }
            }
            insertAt = last >= 0 ? last + 1 : this.finsList.length;
        }
        this.finsList.splice(insertAt, 0, fin);

        const ai = this.finsList.findIndex(f => f.id === this.fins.id);
        if (ai >= 0) {
            this.activeFinIndex = ai;
        }
        this.fins = this.finsList[this.activeFinIndex] ?? this.finsList[0];
    }

    private getFinIdsAttachedToBodyId(parentBodyId: number): number[] {
        const idx = this.bodyComponents.findIndex(b => b.id === parentBodyId);
        if (idx < 0) {
            return [];
        }
        return this.finsList
            .filter(f => f.parentBodyId === parentBodyId || (f.parentBodyId == null && idx === 0))
            .map(f => f.id);
    }

    private applyFinOrderForParent(parentBodyId: number, newOrderIds: number[]): void {
        const blockIds = new Set(this.getFinIdsAttachedToBodyId(parentBodyId));
        if (blockIds.size === 0) {
            return;
        }
        const byId = new Map(this.finsList.map(f => [f.id, f]));
        const newBlock = newOrderIds.map(id => byId.get(id)!).filter(Boolean);
        if (newBlock.length !== blockIds.size) {
            return;
        }
        this.finsList = this.replaceBlockInList(this.finsList, f => blockIds.has(f.id), newBlock);
        const ai = this.finsList.findIndex(f => f.id === this.fins.id);
        if (ai >= 0) {
            this.activeFinIndex = ai;
        }
        this.fins = this.finsList[this.activeFinIndex] ?? this.finsList[0];
    }

    private moveIdBeforeInList(ids: number[], dragId: number, targetId: number): number[] {
        const from = ids.indexOf(dragId);
        const to = ids.indexOf(targetId);
        if (from < 0 || to < 0 || from === to) {
            return ids;
        }
        const next = [...ids];
        next.splice(from, 1);
        const newTo = next.indexOf(targetId);
        next.splice(newTo, 0, dragId);
        return next;
    }

    private applyTreeReorder(source: ComponentTreeNode, target: ComponentTreeNode): void {
        if (source.type === 'bodyTube' || source.type === 'transition') {
            const dragId = source.id!;
            if (target.type === 'noseCone') {
                let order = this.getBodyVisualOrderIds().filter(id => id !== dragId);
                order.unshift(dragId);
                this.applyBodyVisualOrder(order);
            } else if (target.type === 'bodyTube' || target.type === 'transition') {
                const order = this.moveIdBeforeInList(this.getBodyVisualOrderIds(), dragId, target.id!);
                this.applyBodyVisualOrder(order);
            }
            this.syncComponentsArray();
            this.assignComponentNumbers();
            this.renderBodyComponents();
            this.updateAllBodyComponents();
            this.updateTotalRocketProperties();
            this.updateRocketInfo();
            this.updateComponentTree();
            this.draw();
            return;
        }

        if (this.treeInternalDragTypes.includes(source.type as any)) {
            if (target.type === 'bodyTube' || target.type === 'transition') {
                if (target.id === source.component.parentId) {
                    return;
                }
                this.reparentInternalToParent(source.id!, target.id!, null);
            } else if (this.treeInternalDragTypes.includes(target.type as any)) {
                if (target.component.parentId === source.component.parentId) {
                    const parentId = source.component.parentId;
                    const order = this.moveIdBeforeInList(
                        this.getInternalIdsInDisplayOrder(parentId),
                        source.id!,
                        target.id!
                    );
                    this.applyInternalOrder(parentId, order);
                } else {
                    this.reparentInternalToParent(
                        source.id!,
                        target.component.parentId,
                        target.id!
                    );
                }
            }
            this.syncComponentsArray();
            this.updateTotalRocketProperties();
            this.updateRocketInfo();
            this.updateComponentTree();
            this.draw();
            return;
        }

        if (source.type === 'fins') {
            if (target.type === 'bodyTube' || target.type === 'transition') {
                if (target.id === this.resolveFinParentBodyId(source.component)) {
                    return;
                }
                this.reparentFinToParent(source.component, target.id!, null);
            } else if (target.type === 'fins') {
                const pa = this.resolveFinParentBodyId(source.component);
                const pb = this.resolveFinParentBodyId(target.component);
                if (pa === pb) {
                    const ids = this.getFinIdsAttachedToBodyId(pa!);
                    const order = this.moveIdBeforeInList(ids, source.component.id, target.component.id);
                    this.applyFinOrderForParent(pa!, order);
                } else if (pb != null) {
                    this.reparentFinToParent(source.component, pb, target.component.id);
                }
            }
            this.syncComponentsArray();
            this.refreshFinSelector();
            this.refreshFinParentSelection();
            this.updateFinsUI();
            this.updateFinsProperties();
            this.updateTotalRocketProperties();
            this.updateRocketInfo();
            this.updateComponentTree();
            this.draw();
        }
    }

    // ========================================
    // PARAMETER MODAL FUNCTIONS
    // ========================================

    // Body Tube Parameter Modal
    private openBodyTubeParameterModal(componentId: number): void {
        const component = this.bodyComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingBodyComponentId = componentId;
        
        // Reset flag if not set by add function (i.e., opening existing component)
        if (!this.isNewlyAddedBodyComponent) {
            this.isNewlyAddedBodyComponent = false;
        }
        
        // Backup component state before opening modal
        this.editingBodyComponentBackup = JSON.parse(JSON.stringify(component));
        
        // Show modal first
        const modal = document.getElementById('bodyTubeModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            // Use setTimeout to ensure DOM is ready
            setTimeout(() => {
                // Populate modal fields
                const lengthInput = document.getElementById('bodyTubeLength') as HTMLInputElement;
                const diameterInput = document.getElementById('bodyTubeDiameter') as HTMLInputElement;
                const wallThicknessInput = document.getElementById('bodyTubeWallThickness') as HTMLInputElement;
                const materialSelect = document.getElementById('bodyTubeMaterial') as HTMLSelectElement;
                const finishSelect = document.getElementById('bodyTubeFinish') as HTMLSelectElement;
                const notesInput = document.getElementById('bodyTubeNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('bodyTubeUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('bodyTubeColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('bodyTubeColorPicker') as HTMLInputElement;
                
                // Convert from cm (internal) to current unit system for display
                if (lengthInput) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                    this.syncBodyTubeLengthInputSpinnerStep(lengthInput);
                }
                if (diameterInput) {
                    const diameterInM = component.diameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    diameterInput.value = convertedDiameter.toFixed(2);
                }
                if (wallThicknessInput) {
                    // wallThickness is in mm, convert to current unit system
                    const thicknessInM = component.wallThickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    wallThicknessInput.value = convertedThickness.toFixed(6);
                }
                if (materialSelect) materialSelect.value = component.material;
                if (finishSelect) finishSelect.value = component.finish;
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getBodyComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                // Setup live updates
                this.setupBodyTubeLiveUpdates(component);
                
                this.setupBodyTubeParameterModalEvents();
                this.setupGenericTabEvents('bodyTubeModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupBodyTubeLiveUpdates(component: any): void {
        const lengthInput = document.getElementById('bodyTubeLength') as HTMLInputElement;
        this.syncBodyTubeLengthInputSpinnerStep(lengthInput);
        const diameterInput = document.getElementById('bodyTubeDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('bodyTubeWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('bodyTubeMaterial') as HTMLSelectElement;
        const finishSelect = document.getElementById('bodyTubeFinish') as HTMLSelectElement;
        const notesInput = document.getElementById('bodyTubeNotes') as HTMLTextAreaElement;

        if (lengthInput) lengthInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!lengthInput.value || lengthInput.value.trim() === '' || lengthInput.value === '-' || lengthInput.value === '.' || lengthInput.value === ',') {
                return;
            }
            const value = this.parseNumericInput(lengthInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateTotalRocketProperties();
            this.draw();
        };

        this.setupBodyTubeLengthStepperControls(lengthInput, component);

        if (diameterInput) diameterInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!diameterInput.value || diameterInput.value.trim() === '' || diameterInput.value === '-' || diameterInput.value === '.' || diameterInput.value === ',') {
                return;
            }
            const value = this.parseNumericInput(diameterInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.diameter = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (wallThicknessInput) wallThicknessInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!wallThicknessInput.value || wallThicknessInput.value.trim() === '' || wallThicknessInput.value === '-' || wallThicknessInput.value === '.' || wallThicknessInput.value === ',') {
                return;
            }
            
            const value = this.parseNumericInput(wallThicknessInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value < 0) {
                return;
            }
            
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            let wallThicknessInMm = valueInM * 1000; // m to mm
            
            // Duvar kalınlığı yarı çaptan büyük olamaz
            const maxWallThicknessInMm = (component.diameter / 2) * 10; // cm to mm (yarı çap)
            if (wallThicknessInMm > maxWallThicknessInMm) {
                wallThicknessInMm = maxWallThicknessInMm;
                // Input değerini de güncelle
                const maxWallThicknessInM = maxWallThicknessInMm / 1000; // mm to m
                const convertedMaxValue = this.convertLengthFromMKS(maxWallThicknessInM);
                wallThicknessInput.value = convertedMaxValue.toFixed(6);
                this.showAlert(`Duvar kalınlığı yarı çaptan (${convertedMaxValue.toFixed(6)} ${this.getUnitSystemInfo().lengthSymbol}) büyük olamaz.`, 'warning');
            }
            
            component.wallThickness = wallThicknessInMm;
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (materialSelect) materialSelect.onchange = () => {
            if (materialSelect.value === 'custom') {
                this.openCustomMaterialModal('bodyTubeMaterial');
            } else {
                component.material = materialSelect.value;
                this.updateTotalRocketProperties();
                this.draw();
            }
        };

        if (finishSelect) finishSelect.onchange = () => {
            component.finish = finishSelect.value;
            this.draw();
        };

        if (notesInput) notesInput.oninput = () => {
            component.notes = notesInput.value;
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('bodyTubeUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('bodyTubeColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('bodyTubeColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupBodyTubeParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeBodyTubeModalBtn');
        const saveBtn = document.getElementById('saveBodyTubeBtn');
        const cancelBtn = document.getElementById('cancelBodyTubeBtn');
        const modal = document.getElementById('bodyTubeModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('bodyTubeModal');
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.saveBodyTubeParameters();
                this.closeModal('bodyTubeModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelEditingBodyComponentChanges();
                this.closeModal('bodyTubeModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) this.closeModal('bodyTubeModal');
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private saveBodyTubeParameters(): void {
        if (!this.editingBodyComponentId) return;
        
        const component = this.bodyComponents.find(c => c.id === this.editingBodyComponentId);
        if (!component) return;
        
        const lengthInput = document.getElementById('bodyTubeLength') as HTMLInputElement;
        const diameterInput = document.getElementById('bodyTubeDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('bodyTubeWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('bodyTubeMaterial') as HTMLSelectElement;
        const finishSelect = document.getElementById('bodyTubeFinish') as HTMLSelectElement;
        const notesInput = document.getElementById('bodyTubeNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('bodyTubeUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('bodyTubeColorHex') as HTMLInputElement;
        
        // Convert from current unit system to cm (internal storage)
        if (lengthInput) {
            const value = this.parseNumericInput(lengthInput.value) || 30;
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
        }
        if (diameterInput) {
            const value = this.parseNumericInput(diameterInput.value) || 10;
            const valueInM = this.convertLengthToMKS(value);
            component.diameter = valueInM * 100; // m to cm
        }
        if (wallThicknessInput) {
            const value = this.parseNumericInput(wallThicknessInput.value) || 2;
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            let wallThicknessInMm = valueInM * 1000; // m to mm
            
            // Duvar kalınlığı yarı çaptan büyük olamaz
            const maxWallThicknessInMm = (component.diameter / 2) * 10; // cm to mm (yarı çap)
            if (wallThicknessInMm > maxWallThicknessInMm) {
                wallThicknessInMm = maxWallThicknessInMm;
                // Input değerini de güncelle
                const maxWallThicknessInM = maxWallThicknessInMm / 1000; // mm to m
                const convertedMaxValue = this.convertLengthFromMKS(maxWallThicknessInM);
                wallThicknessInput.value = convertedMaxValue.toFixed(6);
                this.showAlert(`Duvar kalınlığı yarı çaptan (${convertedMaxValue.toFixed(6)} ${this.getUnitSystemInfo().lengthSymbol}) büyük olamaz.`, 'warning');
            }
            
            component.wallThickness = wallThicknessInMm;
        }
        if (materialSelect) component.material = materialSelect.value;
        if (finishSelect) component.finish = finishSelect.value;
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingBodyComponentId = null;
        this.isNewlyAddedBodyComponent = false;
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Transition Parameter Modal
    private openTransitionParameterModal(componentId: number): void {
        const component = this.bodyComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingBodyComponentId = componentId;
        
        // Reset flag if not set by add function (i.e., opening existing component)
        if (!this.isNewlyAddedBodyComponent) {
            this.isNewlyAddedBodyComponent = false;
        }
        
        // Backup component state before opening modal
        this.editingBodyComponentBackup = JSON.parse(JSON.stringify(component));
        
        // Show modal first
        const modal = document.getElementById('transitionModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            // Use setTimeout to ensure DOM is ready
            setTimeout(() => {
                // Populate modal fields
                const lengthInput = document.getElementById('transitionLength') as HTMLInputElement;
                const fromDiameterInput = document.getElementById('transitionFromDiameter') as HTMLInputElement;
                const toDiameterInput = document.getElementById('transitionToDiameter') as HTMLInputElement;
                const wallThicknessInput = document.getElementById('transitionWallThickness') as HTMLInputElement;
                const materialSelect = document.getElementById('transitionMaterial') as HTMLSelectElement;
                const finishSelect = document.getElementById('transitionFinish') as HTMLSelectElement;
                const notesInput = document.getElementById('transitionNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('transitionUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('transitionColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('transitionColorPicker') as HTMLInputElement;
                
                // Convert from cm (internal) to current unit system for display
                if (lengthInput) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                }
                if (fromDiameterInput) {
                    const fromDiameterInM = (component.fromDiameter || 8) / 100; // cm to m
                    const convertedFromDiameter = this.convertLengthFromMKS(fromDiameterInM);
                    fromDiameterInput.value = convertedFromDiameter.toFixed(2);
                }
                if (toDiameterInput) {
                    const toDiameterInM = (component.toDiameter || 10) / 100; // cm to m
                    const convertedToDiameter = this.convertLengthFromMKS(toDiameterInM);
                    toDiameterInput.value = convertedToDiameter.toFixed(2);
                }
                if (wallThicknessInput) {
                    // wallThickness is in mm, convert to current unit system
                    const thicknessInM = component.wallThickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    wallThicknessInput.value = convertedThickness.toFixed(6);
                }
                if (materialSelect) materialSelect.value = component.material;
                if (finishSelect) finishSelect.value = component.finish;
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getBodyComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                // Setup live updates
                this.setupTransitionLiveUpdates(component);
                
                this.setupTransitionParameterModalEvents();
                this.setupGenericTabEvents('transitionModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupTransitionLiveUpdates(component: any): void {
        const lengthInput = document.getElementById('transitionLength') as HTMLInputElement;
        const fromDiameterInput = document.getElementById('transitionFromDiameter') as HTMLInputElement;
        const toDiameterInput = document.getElementById('transitionToDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('transitionWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('transitionMaterial') as HTMLSelectElement;
        const finishSelect = document.getElementById('transitionFinish') as HTMLSelectElement;
        const notesInput = document.getElementById('transitionNotes') as HTMLTextAreaElement;

        if (lengthInput) lengthInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!lengthInput.value || lengthInput.value.trim() === '' || lengthInput.value === '-' || lengthInput.value === '.' || lengthInput.value === ',') {
                return;
            }
            const value = this.parseNumericInput(lengthInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (fromDiameterInput) fromDiameterInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!fromDiameterInput.value || fromDiameterInput.value.trim() === '' || fromDiameterInput.value === '-' || fromDiameterInput.value === '.' || fromDiameterInput.value === ',') {
                return;
            }
            const value = this.parseNumericInput(fromDiameterInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.fromDiameter = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (toDiameterInput) toDiameterInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!toDiameterInput.value || toDiameterInput.value.trim() === '' || toDiameterInput.value === '-' || toDiameterInput.value === '.' || toDiameterInput.value === ',') {
                return;
            }
            const value = this.parseNumericInput(toDiameterInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value <= 0) {
                return;
            }
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.toDiameter = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (wallThicknessInput) wallThicknessInput.oninput = () => {
            // Boş veya geçersiz değerlerde kontrol yapma (kullanıcı yazarken)
            if (!wallThicknessInput.value || wallThicknessInput.value.trim() === '' || wallThicknessInput.value === '-' || wallThicknessInput.value === '.') {
                return;
            }
            
            const value = this.parseNumericInput(wallThicknessInput.value);
            // Geçerli bir sayı değilse kontrol yapma
            if (isNaN(value) || value < 0) {
                return;
            }
            
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            let wallThicknessInMm = valueInM * 1000; // m to mm
            
            // Duvar kalınlığı minimum yarı çaptan büyük olamaz (fromDiameter ve toDiameter'ın küçüğü)
            const minDiameter = Math.min(component.fromDiameter || 8, component.toDiameter || 10);
            const maxWallThicknessInMm = (minDiameter / 2) * 10; // cm to mm (yarı çap)
            if (wallThicknessInMm > maxWallThicknessInMm) {
                wallThicknessInMm = maxWallThicknessInMm;
                // Input değerini de güncelle
                const maxWallThicknessInM = maxWallThicknessInMm / 1000; // mm to m
                const convertedMaxValue = this.convertLengthFromMKS(maxWallThicknessInM);
                wallThicknessInput.value = convertedMaxValue.toFixed(6);
                this.showAlert(`Duvar kalınlığı minimum yarı çaptan (${convertedMaxValue.toFixed(6)} ${this.getUnitSystemInfo().lengthSymbol}) büyük olamaz.`, 'warning');
            }
            
            component.wallThickness = wallThicknessInMm;
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (materialSelect) materialSelect.onchange = () => {
            component.material = materialSelect.value;
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (finishSelect) finishSelect.onchange = () => {
            component.finish = finishSelect.value;
            this.draw();
        };

        if (notesInput) notesInput.oninput = () => {
            component.notes = notesInput.value;
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('transitionUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('transitionColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('transitionColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupTransitionParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeTransitionModalBtn');
        const saveBtn = document.getElementById('saveTransitionBtn');
        const cancelBtn = document.getElementById('cancelTransitionBtn');
        const modal = document.getElementById('transitionModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('transitionModal');
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.saveTransitionParameters();
                this.closeModal('transitionModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelEditingBodyComponentChanges();
                this.closeModal('transitionModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) this.closeModal('transitionModal');
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private saveTransitionParameters(): void {
        if (!this.editingBodyComponentId) return;
        
        const component = this.bodyComponents.find(c => c.id === this.editingBodyComponentId);
        if (!component) return;
        
        const lengthInput = document.getElementById('transitionLength') as HTMLInputElement;
        const fromDiameterInput = document.getElementById('transitionFromDiameter') as HTMLInputElement;
        const toDiameterInput = document.getElementById('transitionToDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('transitionWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('transitionMaterial') as HTMLSelectElement;
        const finishSelect = document.getElementById('transitionFinish') as HTMLSelectElement;
        const notesInput = document.getElementById('transitionNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('transitionUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('transitionColorHex') as HTMLInputElement;
        
        if (lengthInput) component.length = this.parseNumericInput(lengthInput.value) || 5;
        if (fromDiameterInput) component.fromDiameter = this.parseNumericInput(fromDiameterInput.value) || 8;
        if (toDiameterInput) component.toDiameter = this.parseNumericInput(toDiameterInput.value) || 10;
        if (wallThicknessInput) {
            const value = this.parseNumericInput(wallThicknessInput.value) || 2;
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            let wallThicknessInMm = valueInM * 1000; // m to mm
            
            // Duvar kalınlığı minimum yarı çaptan büyük olamaz (fromDiameter ve toDiameter'ın küçüğü)
            const minDiameter = Math.min(component.fromDiameter || 8, component.toDiameter || 10);
            const maxWallThicknessInMm = (minDiameter / 2) * 10; // cm to mm (yarı çap)
            if (wallThicknessInMm > maxWallThicknessInMm) {
                wallThicknessInMm = maxWallThicknessInMm;
                // Input değerini de güncelle
                const maxWallThicknessInM = maxWallThicknessInMm / 1000; // mm to m
                const convertedMaxValue = this.convertLengthFromMKS(maxWallThicknessInM);
                wallThicknessInput.value = convertedMaxValue.toFixed(6);
                this.showAlert(`Duvar kalınlığı minimum yarı çaptan (${convertedMaxValue.toFixed(6)} ${this.getUnitSystemInfo().lengthSymbol}) büyük olamaz.`, 'warning');
            }
            
            component.wallThickness = wallThicknessInMm;
        }
        if (materialSelect) component.material = materialSelect.value;
        if (finishSelect) component.finish = finishSelect.value;
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingBodyComponentId = null;
        this.isNewlyAddedBodyComponent = false;
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Helper function to update position slider limits based on parent body tube length and component position
    private updatePositionSliderLimits(sliderId: string, inputId: string, parentId: number, component?: any): void {
        const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === parentId);
        if (!parentBodyTube) return;
        
        // Get parent body tube length in cm
        const parentLengthCm = parentBodyTube.length;
        
        // Calculate limits based on component's current position
        // positionFromTop: distance from the top (nose cone side) of the body tube
        // positionOffset: horizontal offset from that position (with 0.5 multiplier in drawing)
        // In drawing: component's right edge is at (parentLength - positionFromTop) from the start
        // We need to ensure the component stays within the body tube bounds
        
        let minValueCm = -parentLengthCm;
        let maxValueCm = parentLengthCm;
        
        if (component) {
            const positionFromTop = component.positionFromTop || 0;
            const componentLength = this.getComponentLength(component);
            
            // Component's right edge is at distance (parentLength - positionFromTop) from the start of body tube
            // Max offset: component can move right all the way to the nose cone tip
            // We need to calculate the actual distance from component's right edge to nose cone tip
            // This depends on where the parent body tube is positioned in the rocket structure
            let parentBodyTubeIndex = this.bodyComponents.findIndex(b => b.id === parentId);
            let bodyComponentsBeforeParent = 0;
            for (let i = 0; i < parentBodyTubeIndex; i++) {
                bodyComponentsBeforeParent += this.bodyComponents[i].length;
            }
            // Component's right edge (without offset) is at: parentBodyTube.length - positionFromTop from parent's right end
            // Parent's right end is at: bodyComponentsBeforeParent + parentBodyTube.length from body start
            // Nose cone tip is at: this.noseCone.length from nose cone start
            // In the coordinate system: body components are to the left of nose cone
            // Distance from component right edge to nose cone tip: 
            // noseConeLength + (bodyComponentsBeforeParent + parentBodyTube.length - (parentBodyTube.length - positionFromTop))
            // = noseConeLength + bodyComponentsBeforeParent + positionFromTop
            // Actually, let's think: component right edge is at distance (parentLength - positionFromTop) from parent right end
            // Parent right end is at distance (bodyComponentsBeforeParent + parentLength) from body start
            // Body start is at distance (totalBodyLength) from nose cone start
            // So parent right end is at: totalBodyLength - (bodyComponentsBeforeParent + parentLength) from nose cone start
            // Component right edge is at: totalBodyLength - (bodyComponentsBeforeParent + parentLength) + (parentLength - positionFromTop)
            // = totalBodyLength - bodyComponentsBeforeParent - positionFromTop from nose cone start
            // Nose cone tip is at: +noseConeLength from nose cone start
            // Distance from component right edge to nose cone tip: noseConeLength - (totalBodyLength - bodyComponentsBeforeParent - positionFromTop)
            // But wait, totalBodyLength includes all body components, so:
            // totalBodyLength = bodyComponentsBeforeParent + parentLength + bodyComponentsAfterParent
            // So: noseConeLength - (bodyComponentsBeforeParent + parentLength + bodyComponentsAfterParent - bodyComponentsBeforeParent - positionFromTop)
            // = noseConeLength - (parentLength + bodyComponentsAfterParent - positionFromTop)
            // Actually, simpler: component right edge position from nose cone start = -(bodyComponentsBeforeParent + parentLength - positionFromTop)
            // Nose cone tip position from nose cone start = +noseConeLength
            // Distance = noseConeLength - (-(bodyComponentsBeforeParent + parentLength - positionFromTop))
            // = noseConeLength + bodyComponentsBeforeParent + parentLength - positionFromTop
            const distanceToNoseConeTip = this.noseCone.length + bodyComponentsBeforeParent + parentLengthCm - positionFromTop;
            // Since offset is multiplied by 0.5 in drawing (offsetMultiplier = 0.5)
            // To move X cm right, we need offset = X * 2
            maxValueCm = distanceToNoseConeTip * 2; // Can move right all the way to nose cone tip
            
            // Min offset: can move left (into the body) 
            // The component's right edge starts at (parentLength - positionFromTop) from the start
            // To move it all the way to the start of the body tube, we need to move it (parentLength - positionFromTop) cm left
            // But offset is multiplied by 0.5 in drawing (offsetMultiplier = 0.5)
            // So to move X cm, we need offset = X * 2
            // To move (parentLength - positionFromTop) cm left, we need offset = -2 * (parentLength - positionFromTop)
            minValueCm = -2 * (parentLengthCm - positionFromTop); // Can move left up to the start of the body tube
        }
        
        // Convert limits from cm to current unit system for display
        // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
        // So we need to show the actual movement limits, not the stored offset limits
        const actualMinMovementCm = minValueCm * 0.5; // Apply offsetMultiplier
        const actualMaxMovementCm = maxValueCm * 0.5; // Apply offsetMultiplier
        const minValueInM = actualMinMovementCm / 100; // cm to m
        const maxValueInM = actualMaxMovementCm / 100; // cm to m
        const convertedMinValue = this.convertLengthFromMKS(minValueInM);
        const convertedMaxValue = this.convertLengthFromMKS(maxValueInM);
        
        const positionSlider = document.getElementById(sliderId) as HTMLInputElement;
        const positionInput = document.getElementById(inputId) as HTMLInputElement;
        
        if (positionSlider) {
            positionSlider.min = String(convertedMinValue);
            positionSlider.max = String(convertedMaxValue);
        }
        
        if (positionInput) {
            positionInput.min = String(convertedMinValue);
            positionInput.max = String(convertedMaxValue);
        }
    }

    // Inner Tube Parameter Modal
    private openInnerTubeParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Reset flag if not set by add function (i.e., opening existing component)
        if (!this.isNewlyAddedInternalComponent) {
            this.isNewlyAddedInternalComponent = false;
        }
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        // Show modal first
        const modal = document.getElementById('innerTubeModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            // Use setTimeout to ensure DOM is ready
            setTimeout(() => {
                this.populateParentBodySelect('innerTubeModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('innerTubeModalPositionSlider', 'innerTubeModalPositionOffset', component.parentId, component);
                
                // Populate modal fields
                const lengthInput = document.getElementById('innerTubeModalLength') as HTMLInputElement;
                const outerDiameterInput = document.getElementById('innerTubeModalOuterDiameter') as HTMLInputElement;
                const wallThicknessInput = document.getElementById('innerTubeModalWallThickness') as HTMLInputElement;
                const materialSelect = document.getElementById('innerTubeModalMaterial') as HTMLSelectElement;
                const positionSlider = document.getElementById('innerTubeModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('innerTubeModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('innerTubeModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('innerTubeModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('innerTubeModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('innerTubeModalColorPicker') as HTMLInputElement;
                
                // Convert from cm (internal) to current unit system for display
                if (lengthInput) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                }
                if (outerDiameterInput) {
                    const diameterInM = component.outerDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    outerDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (wallThicknessInput) {
                    // wallThickness is in mm, convert to current unit system
                    const thicknessInM = component.wallThickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    wallThicknessInput.value = convertedThickness.toFixed(6);
                }
                if (materialSelect) materialSelect.value = component.material;
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                // Sync slider and input
                this.setupSliderInputSync('innerTubeModalPositionSlider', 'innerTubeModalPositionOffset');
                
                // Sync materials from bodyTubeMaterial
                this.syncMaterialsFromBodyTube();
                
                // Setup live updates
                this.setupInnerTubeLiveUpdates(component);
                
                this.setupInnerTubeParameterModalEvents();
                this.setupGenericTabEvents('innerTubeModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupInnerTubeLiveUpdates(component: any): void {
        const lengthInput = document.getElementById('innerTubeModalLength') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('innerTubeModalOuterDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('innerTubeModalWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('innerTubeModalMaterial') as HTMLSelectElement;
        const positionSlider = document.getElementById('innerTubeModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('innerTubeModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('innerTubeModalParent') as HTMLSelectElement;

        if (lengthInput) lengthInput.oninput = () => {
            const value = this.parseNumericInput(lengthInput.value) || 10;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.draw();
        };

        if (outerDiameterInput) outerDiameterInput.oninput = () => {
            const value = this.parseNumericInput(outerDiameterInput.value) || 3;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
            this.draw();
        };

        if (wallThicknessInput) wallThicknessInput.oninput = () => {
            const value = this.parseNumericInput(wallThicknessInput.value) || 0.5;
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.wallThickness = valueInM * 1000; // m to mm
            this.draw();
        };

        if (materialSelect) materialSelect.onchange = () => {
            if (materialSelect.value === 'custom') {
                this.openCustomMaterialModal('innerTubeModalMaterial');
            } else {
                component.material = materialSelect.value;
                this.updateTotalRocketProperties();
                this.draw();
            }
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('innerTubeModalPositionSlider', 'innerTubeModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('innerTubeModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('innerTubeModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('innerTubeModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupInnerTubeParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeInnerTubeModalBtn');
        const saveBtn = document.getElementById('saveInnerTubeModalBtn');
        const cancelBtn = document.getElementById('cancelInnerTubeModalBtn');
        const modal = document.getElementById('innerTubeModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('innerTubeModal');
        }
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.saveInnerTubeParameters();
                this.closeModal('innerTubeModal');
            };
        }
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                this.cancelEditingInternalComponentChanges();
                this.closeModal('innerTubeModal');
            };
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) this.closeModal('innerTubeModal');
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private saveInnerTubeParameters(): void {
        if (!this.editingInternalComponentId) return;
        
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const lengthInput = document.getElementById('innerTubeModalLength') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('innerTubeModalOuterDiameter') as HTMLInputElement;
        const wallThicknessInput = document.getElementById('innerTubeModalWallThickness') as HTMLInputElement;
        const materialSelect = document.getElementById('innerTubeModalMaterial') as HTMLSelectElement;
        const positionInput = document.getElementById('innerTubeModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('innerTubeModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('innerTubeModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('innerTubeModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('innerTubeModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to cm (internal storage)
        if (lengthInput) {
            const value = this.parseNumericInput(lengthInput.value) || 10;
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
        }
        if (outerDiameterInput) {
            const value = this.parseNumericInput(outerDiameterInput.value) || 5;
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
        }
        if (wallThicknessInput) {
            const value = this.parseNumericInput(wallThicknessInput.value) || 1.5;
            const valueInM = this.convertLengthToMKS(value);
            component.wallThickness = valueInM * 1000; // m to mm
        }
        if (materialSelect) component.material = materialSelect.value;
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.isNewlyAddedInternalComponent = false;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Bulkhead Parameter Modal
    private openBulkheadParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Reset flag if not set by add function (i.e., opening existing component)
        if (!this.isNewlyAddedInternalComponent) {
            this.isNewlyAddedInternalComponent = false;
        }
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('bulkheadModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('bulkheadModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('bulkheadModalPositionSlider', 'bulkheadModalPositionOffset', component.parentId, component);
                
                const thicknessInput = document.getElementById('bulkheadModalThickness') as HTMLInputElement;
                const outerDiameterInput = document.getElementById('bulkheadModalOuterDiameter') as HTMLInputElement;
                const innerDiameterInput = document.getElementById('bulkheadModalInnerDiameter') as HTMLInputElement;
                const screwHolesInput = document.getElementById('bulkheadModalScrewHoles') as HTMLInputElement;
                const materialSelect = document.getElementById('bulkheadModalMaterial') as HTMLSelectElement;
                const positionSlider = document.getElementById('bulkheadModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('bulkheadModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('bulkheadModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('bulkheadModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('bulkheadModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('bulkheadModalColorPicker') as HTMLInputElement;
                
                const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
                // Use component values or defaults: thickness in mm, diameters in cm
                // For new components, if thickness is 0 or missing, use default 3 mm
                let defaultThickness = component.thickness;
                if (defaultThickness === undefined || defaultThickness === null || defaultThickness === 0) {
                    defaultThickness = 3; // Default 3 mm
                    component.thickness = defaultThickness; // Set it on the component
                }
                const defaultOuterDiameter = (component.outerDiameter !== undefined && component.outerDiameter !== null && component.outerDiameter !== 0) 
                    ? component.outerDiameter 
                    : (parentBodyTube ? parentBodyTube.diameter : 10);
                if (component.outerDiameter === undefined || component.outerDiameter === null || component.outerDiameter === 0) {
                    component.outerDiameter = defaultOuterDiameter; // Set it on the component
                }
                const defaultInnerDiameter = (component.innerDiameter !== undefined && component.innerDiameter !== null) 
                    ? component.innerDiameter 
                    : 0;
                if (component.innerDiameter === undefined || component.innerDiameter === null) {
                    component.innerDiameter = defaultInnerDiameter; // Set it on the component
                }
                
                // Convert from mm (thickness) and cm (diameters) to current unit system for display
                if (thicknessInput) {
                    const thicknessInM = defaultThickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    // Use more decimal places for small values to avoid rounding to 0.00
                    if (convertedThickness < 0.01) {
                        thicknessInput.value = convertedThickness.toFixed(4);
                    } else {
                        thicknessInput.value = convertedThickness.toFixed(2);
                    }
                }
                if (outerDiameterInput) {
                    const diameterInM = defaultOuterDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    outerDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (innerDiameterInput) {
                    const diameterInM = defaultInnerDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    innerDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (screwHolesInput) screwHolesInput.value = String(component.screwHoles || 0);
                if (materialSelect) materialSelect.value = component.material;
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                this.setupSliderInputSync('bulkheadModalPositionSlider', 'bulkheadModalPositionOffset');
                
                // Sync materials from bodyTubeMaterial
                this.syncMaterialsFromBodyTube();
                
                // Setup live updates
                this.setupBulkheadLiveUpdates(component);
                
                this.setupBulkheadParameterModalEvents();
                this.setupGenericTabEvents('bulkheadModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupBulkheadLiveUpdates(component: any): void {
        const thicknessInput = document.getElementById('bulkheadModalThickness') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('bulkheadModalOuterDiameter') as HTMLInputElement;
        const innerDiameterInput = document.getElementById('bulkheadModalInnerDiameter') as HTMLInputElement;
        const screwHolesInput = document.getElementById('bulkheadModalScrewHoles') as HTMLInputElement;
        const materialSelect = document.getElementById('bulkheadModalMaterial') as HTMLSelectElement;
        const positionSlider = document.getElementById('bulkheadModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('bulkheadModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('bulkheadModalParent') as HTMLSelectElement;

        if (thicknessInput) thicknessInput.oninput = () => {
            const inputValue = this.parseNumericInput(thicknessInput.value);
            // If input is empty/invalid, preserve existing value
            if (isNaN(inputValue) || thicknessInput.value.trim() === '') {
                // Keep existing value, don't change it
                return;
            }
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(inputValue);
            component.thickness = valueInM * 1000; // m to mm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (outerDiameterInput) outerDiameterInput.oninput = () => {
            const value = this.parseNumericInput(outerDiameterInput.value) || 10;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (innerDiameterInput) innerDiameterInput.oninput = () => {
            const value = this.parseNumericInput(innerDiameterInput.value) || 0;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.innerDiameter = valueInM * 100; // m to cm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (screwHolesInput) screwHolesInput.oninput = () => {
            component.screwHoles = parseInt(screwHolesInput.value) || 0;
            this.draw();
        };

        if (materialSelect) materialSelect.onchange = () => {
            if (materialSelect.value === 'custom') {
                this.openCustomMaterialModal('bulkheadModalMaterial');
            } else {
                component.material = materialSelect.value;
                this.updateTotalRocketProperties();
                this.draw();
            }
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('bulkheadModalPositionSlider', 'bulkheadModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('bulkheadModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('bulkheadModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('bulkheadModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupBulkheadParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeBulkheadModalBtn');
        const saveBtn = document.getElementById('saveBulkheadModalBtn');
        const cancelBtn = document.getElementById('cancelBulkheadModalBtn');
        const modal = document.getElementById('bulkheadModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('bulkheadModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveBulkheadParameters(); this.closeModal('bulkheadModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('bulkheadModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('bulkheadModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveBulkheadParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const thicknessInput = document.getElementById('bulkheadModalThickness') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('bulkheadModalOuterDiameter') as HTMLInputElement;
        const innerDiameterInput = document.getElementById('bulkheadModalInnerDiameter') as HTMLInputElement;
        const screwHolesInput = document.getElementById('bulkheadModalScrewHoles') as HTMLInputElement;
        const materialSelect = document.getElementById('bulkheadModalMaterial') as HTMLSelectElement;
        const positionInput = document.getElementById('bulkheadModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('bulkheadModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('bulkheadModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('bulkheadModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('bulkheadModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to mm (thickness) and cm (diameters) for internal storage
        if (thicknessInput) {
            const inputValue = this.parseNumericInput(thicknessInput.value);
            // If input is empty/invalid, preserve existing value
            if (isNaN(inputValue) || thicknessInput.value.trim() === '') {
                // Keep existing value, don't change it
            } else if (inputValue === 0 && component.thickness && component.thickness > 0) {
                // If input is 0 but component has a non-zero value, it might be a rounding issue
                // Check if the existing value in current unit system would round to 0
                const existingValueInM = component.thickness / 1000; // mm to m
                const existingValueInCurrentUnit = this.convertLengthFromMKS(existingValueInM);
                // If existing value rounds to 0 with 2 decimal places, preserve it
                if (existingValueInCurrentUnit < 0.01) {
                    // Keep existing value, don't overwrite with 0
                } else {
                    // Input is truly 0, update it
                    component.thickness = 0;
                }
            } else {
                // Update with new value
                const valueInM = this.convertLengthToMKS(inputValue);
                component.thickness = valueInM * 1000; // m to mm
            }
        }
        if (outerDiameterInput) {
            const value = this.parseNumericInput(outerDiameterInput.value) || 10;
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
        }
        if (innerDiameterInput) {
            const value = this.parseNumericInput(innerDiameterInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.innerDiameter = valueInM * 100; // m to cm
        }
        if (screwHolesInput) component.screwHoles = parseInt(screwHolesInput.value) || 0;
        if (materialSelect) component.material = materialSelect.value;
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Engine Block Parameter Modal
    private openEngineBlockParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('engineBlockModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('engineBlockModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('engineBlockModalPositionSlider', 'engineBlockModalPositionOffset', component.parentId, component);
                
                const thicknessInput = document.getElementById('engineBlockModalThickness') as HTMLInputElement;
                const outerDiameterInput = document.getElementById('engineBlockModalOuterDiameter') as HTMLInputElement;
                const innerDiameterInput = document.getElementById('engineBlockModalInnerDiameter') as HTMLInputElement;
                const materialSelect = document.getElementById('engineBlockModalMaterial') as HTMLSelectElement;
                const positionSlider = document.getElementById('engineBlockModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('engineBlockModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('engineBlockModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('engineBlockModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('engineBlockModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('engineBlockModalColorPicker') as HTMLInputElement;
                
                const parentBodyTube = this.bodyComponents.find(bodyComp => bodyComp.id === component.parentId);
                const defaultOuterDiameter = component.outerDiameter || (parentBodyTube ? parentBodyTube.diameter : 10);
                const defaultInnerDiameter = component.innerDiameter || 0;
                
                // Convert from mm (thickness) and cm (diameters) to current unit system for display
                if (thicknessInput) {
                    const thicknessInM = component.thickness / 1000; // mm to m
                    const convertedThickness = this.convertLengthFromMKS(thicknessInM);
                    thicknessInput.value = convertedThickness.toFixed(2);
                }
                if (outerDiameterInput) {
                    const diameterInM = defaultOuterDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    outerDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (innerDiameterInput) {
                    const diameterInM = defaultInnerDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    innerDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (materialSelect) materialSelect.value = component.material;
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                this.setupSliderInputSync('engineBlockModalPositionSlider', 'engineBlockModalPositionOffset');
                
                // Sync materials from bodyTubeMaterial
                this.syncMaterialsFromBodyTube();
                
                // Setup live updates
                this.setupEngineBlockLiveUpdates(component);
                
                this.setupEngineBlockParameterModalEvents();
                this.setupGenericTabEvents('engineBlockModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupEngineBlockLiveUpdates(component: any): void {
        const thicknessInput = document.getElementById('engineBlockModalThickness') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('engineBlockModalOuterDiameter') as HTMLInputElement;
        const innerDiameterInput = document.getElementById('engineBlockModalInnerDiameter') as HTMLInputElement;
        const materialSelect = document.getElementById('engineBlockModalMaterial') as HTMLSelectElement;
        const positionSlider = document.getElementById('engineBlockModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('engineBlockModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('engineBlockModalParent') as HTMLSelectElement;

        if (thicknessInput) thicknessInput.oninput = () => {
            const value = this.parseNumericInput(thicknessInput.value) || 5;
            // Convert from current unit system to mm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.thickness = valueInM * 1000; // m to mm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (outerDiameterInput) outerDiameterInput.oninput = () => {
            const value = this.parseNumericInput(outerDiameterInput.value) || 10;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (innerDiameterInput) innerDiameterInput.oninput = () => {
            const value = this.parseNumericInput(innerDiameterInput.value) || 0;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.innerDiameter = valueInM * 100; // m to cm
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (materialSelect) materialSelect.onchange = () => {
            if (materialSelect.value === 'custom') {
                this.openCustomMaterialModal('engineBlockModalMaterial');
            } else {
                component.material = materialSelect.value;
                this.updateTotalRocketProperties();
                this.draw();
            }
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('engineBlockModalPositionSlider', 'engineBlockModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('engineBlockModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('engineBlockModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('engineBlockModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupEngineBlockParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeEngineBlockModalBtn');
        const saveBtn = document.getElementById('saveEngineBlockModalBtn');
        const cancelBtn = document.getElementById('cancelEngineBlockModalBtn');
        const modal = document.getElementById('engineBlockModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('engineBlockModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveEngineBlockParameters(); this.closeModal('engineBlockModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('engineBlockModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('engineBlockModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveEngineBlockParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const thicknessInput = document.getElementById('engineBlockModalThickness') as HTMLInputElement;
        const outerDiameterInput = document.getElementById('engineBlockModalOuterDiameter') as HTMLInputElement;
        const innerDiameterInput = document.getElementById('engineBlockModalInnerDiameter') as HTMLInputElement;
        const materialSelect = document.getElementById('engineBlockModalMaterial') as HTMLSelectElement;
        const positionInput = document.getElementById('engineBlockModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('engineBlockModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('engineBlockModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('engineBlockModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('engineBlockModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to mm (thickness) and cm (diameters) for internal storage
        if (thicknessInput) {
            const value = this.parseNumericInput(thicknessInput.value) || 5;
            const valueInM = this.convertLengthToMKS(value);
            component.thickness = valueInM * 1000; // m to mm
        }
        if (outerDiameterInput) {
            const value = this.parseNumericInput(outerDiameterInput.value) || 10;
            const valueInM = this.convertLengthToMKS(value);
            component.outerDiameter = valueInM * 100; // m to cm
        }
        if (innerDiameterInput) {
            const value = this.parseNumericInput(innerDiameterInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.innerDiameter = valueInM * 100; // m to cm
        }
        if (materialSelect) component.material = materialSelect.value;
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Parachute Parameter Modal
    private openParachuteParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;

        this.ensureParachuteExtendedFields(component);
        
        this.editingInternalComponentId = componentId;
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('parachuteModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('parachuteModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('parachuteModalPositionSlider', 'parachuteModalPositionOffset', component.parentId, component);
                
                const packedDiameterInput = document.getElementById('parachuteModalPackedDiameter') as HTMLInputElement;
                const packedLengthInput = document.getElementById('parachuteModalPackedLength') as HTMLInputElement;
                const massInput = document.getElementById('parachuteModalMass') as HTMLInputElement;
                const positionSlider = document.getElementById('parachuteModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('parachuteModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('parachuteModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('parachuteModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('parachuteModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('parachuteModalColorPicker') as HTMLInputElement;
                const canopyDiameterInput = document.getElementById('parachuteModalCanopyDiameter') as HTMLInputElement;
                const canopyMaterialSelect = document.getElementById('parachuteModalCanopyMaterial') as HTMLSelectElement;
                const canopyDragInput = document.getElementById('parachuteModalCanopyDrag') as HTMLInputElement;
                const shroudCountInput = document.getElementById('parachuteModalShroudLineCount') as HTMLInputElement;
                const shroudLengthInput = document.getElementById('parachuteModalShroudLineLength') as HTMLInputElement;
                const shroudMaterialSelect = document.getElementById('parachuteModalShroudLineMaterial') as HTMLSelectElement;
                
                // Convert from cm (diameters, length) and g (mass) to current unit system for display
                if (packedDiameterInput) {
                    const diameterInM = component.packedDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    packedDiameterInput.value = convertedDiameter.toFixed(2);
                }
                if (packedLengthInput) {
                    const lengthInM = component.packedLength / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    packedLengthInput.value = convertedLength.toFixed(2);
                }
                if (massInput) {
                    const massInKg = component.mass / 1000; // g to kg
                    const convertedMass = this.convertMassFromMKS(massInKg);
                    massInput.value = convertedMass.toFixed(2);
                }
                if (canopyDiameterInput) {
                    const canopyInM = (component.canopyDiameterCm ?? 40) / 100;
                    canopyDiameterInput.value = this.convertLengthFromMKS(canopyInM).toFixed(2);
                }
                if (canopyMaterialSelect) {
                    canopyMaterialSelect.value = component.canopyMaterial || 'ripstopNylon';
                }
                if (canopyDragInput) {
                    canopyDragInput.value = Number(component.canopyDragCoefficient ?? 0.8).toFixed(3);
                }
                if (shroudCountInput) {
                    shroudCountInput.value = String(Math.max(0, Math.floor(Number(component.shroudLineCount) || 0)));
                }
                if (shroudLengthInput) {
                    const shroudM = (component.shroudLineLengthCm ?? 0) / 100;
                    shroudLengthInput.value = this.convertLengthFromMKS(shroudM).toFixed(2);
                }
                if (shroudMaterialSelect) {
                    shroudMaterialSelect.value = component.shroudLineMaterial || 'braidedNylon';
                }
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                this.setupSliderInputSync('parachuteModalPositionSlider', 'parachuteModalPositionOffset');
                
                // Setup live updates
                this.setupParachuteLiveUpdates(component);
                
                this.setupParachuteParameterModalEvents();
                this.setupGenericTabEvents('parachuteModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupParachuteLiveUpdates(component: any): void {
        const packedDiameterInput = document.getElementById('parachuteModalPackedDiameter') as HTMLInputElement;
        const packedLengthInput = document.getElementById('parachuteModalPackedLength') as HTMLInputElement;
        const massInput = document.getElementById('parachuteModalMass') as HTMLInputElement;
        const positionSlider = document.getElementById('parachuteModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('parachuteModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('parachuteModalParent') as HTMLSelectElement;

        if (packedDiameterInput) packedDiameterInput.oninput = () => {
            const value = this.parseNumericInput(packedDiameterInput.value) || 8;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.packedDiameter = valueInM * 100; // m to cm
            this.draw();
        };

        if (packedLengthInput) packedLengthInput.oninput = () => {
            const value = this.parseNumericInput(packedLengthInput.value) || 12;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.packedLength = valueInM * 100; // m to cm
            this.draw();
        };

        if (massInput) massInput.oninput = () => {
            const value = this.parseNumericInput(massInput.value) || 50;
            // Convert from current unit system to g (internal storage)
            const valueInKg = this.convertMassToMKS(value);
            component.mass = valueInKg * 1000; // kg to g
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('parachuteModalPositionSlider', 'parachuteModalPositionOffset', component.parentId, component);
            this.draw();
        };

        const canopyDiameterInput = document.getElementById('parachuteModalCanopyDiameter') as HTMLInputElement;
        const canopyMaterialSelect = document.getElementById('parachuteModalCanopyMaterial') as HTMLSelectElement;
        const canopyDragInput = document.getElementById('parachuteModalCanopyDrag') as HTMLInputElement;
        const shroudCountInput = document.getElementById('parachuteModalShroudLineCount') as HTMLInputElement;
        const shroudLengthInput = document.getElementById('parachuteModalShroudLineLength') as HTMLInputElement;
        const shroudMaterialSelect = document.getElementById('parachuteModalShroudLineMaterial') as HTMLSelectElement;

        if (canopyDiameterInput) canopyDiameterInput.oninput = () => {
            const value = this.parseNumericInput(canopyDiameterInput.value) || 40;
            const valueInM = this.convertLengthToMKS(value);
            component.canopyDiameterCm = Math.max(0.1, valueInM * 100);
            this.updateTotalRocketProperties();
        };
        if (canopyMaterialSelect) canopyMaterialSelect.onchange = () => {
            component.canopyMaterial = canopyMaterialSelect.value;
            this.updateTotalRocketProperties();
        };
        if (canopyDragInput) canopyDragInput.oninput = () => {
            let cd = this.parseNumericInput(canopyDragInput.value);
            if (isNaN(cd)) {
                cd = 0.8;
            }
            component.canopyDragCoefficient = Math.min(3, Math.max(0.01, cd));
            this.updateTotalRocketProperties();
        };
        if (shroudCountInput) shroudCountInput.oninput = () => {
            let n = Math.floor(this.parseNumericInput(shroudCountInput.value) || 0);
            if (n < 0) {
                n = 0;
            }
            if (n > 64) {
                n = 64;
            }
            component.shroudLineCount = n;
            shroudCountInput.value = String(n);
            this.updateTotalRocketProperties();
        };
        if (shroudLengthInput) shroudLengthInput.oninput = () => {
            const value = this.parseNumericInput(shroudLengthInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.shroudLineLengthCm = Math.max(0, valueInM * 100);
            this.updateTotalRocketProperties();
        };
        if (shroudMaterialSelect) shroudMaterialSelect.onchange = () => {
            component.shroudLineMaterial = shroudMaterialSelect.value;
            this.updateTotalRocketProperties();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('parachuteModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('parachuteModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('parachuteModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupParachuteParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeParachuteModalBtn');
        const saveBtn = document.getElementById('saveParachuteModalBtn');
        const cancelBtn = document.getElementById('cancelParachuteModalBtn');
        const modal = document.getElementById('parachuteModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('parachuteModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveParachuteParameters(); this.closeModal('parachuteModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('parachuteModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('parachuteModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveParachuteParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;

        this.ensureParachuteExtendedFields(component);
        
        const packedDiameterInput = document.getElementById('parachuteModalPackedDiameter') as HTMLInputElement;
        const packedLengthInput = document.getElementById('parachuteModalPackedLength') as HTMLInputElement;
        const massInput = document.getElementById('parachuteModalMass') as HTMLInputElement;
        const positionInput = document.getElementById('parachuteModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('parachuteModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('parachuteModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('parachuteModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('parachuteModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to cm (diameters, length) and g (mass) for internal storage
        if (packedDiameterInput) {
            const value = this.parseNumericInput(packedDiameterInput.value) || 8;
            const valueInM = this.convertLengthToMKS(value);
            component.packedDiameter = valueInM * 100; // m to cm
        }
        if (packedLengthInput) {
            const value = this.parseNumericInput(packedLengthInput.value) || 12;
            const valueInM = this.convertLengthToMKS(value);
            component.packedLength = valueInM * 100; // m to cm
        }
        if (massInput) {
            const value = this.parseNumericInput(massInput.value) || 50;
            const valueInKg = this.convertMassToMKS(value);
            component.mass = valueInKg * 1000; // kg to g
        }
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }

        const canopyDiameterInput = document.getElementById('parachuteModalCanopyDiameter') as HTMLInputElement;
        const canopyMaterialSelect = document.getElementById('parachuteModalCanopyMaterial') as HTMLSelectElement;
        const canopyDragInput = document.getElementById('parachuteModalCanopyDrag') as HTMLInputElement;
        const shroudCountInput = document.getElementById('parachuteModalShroudLineCount') as HTMLInputElement;
        const shroudLengthInput = document.getElementById('parachuteModalShroudLineLength') as HTMLInputElement;
        const shroudMaterialSelect = document.getElementById('parachuteModalShroudLineMaterial') as HTMLSelectElement;
        if (canopyDiameterInput) {
            const value = this.parseNumericInput(canopyDiameterInput.value) || 40;
            const valueInM = this.convertLengthToMKS(value);
            component.canopyDiameterCm = Math.max(0.1, valueInM * 100);
        }
        if (canopyMaterialSelect) {
            component.canopyMaterial = canopyMaterialSelect.value;
        }
        if (canopyDragInput) {
            let cd = this.parseNumericInput(canopyDragInput.value);
            if (isNaN(cd)) {
                cd = 0.8;
            }
            component.canopyDragCoefficient = Math.min(3, Math.max(0.01, cd));
        }
        if (shroudCountInput) {
            let n = Math.floor(this.parseNumericInput(shroudCountInput.value) || 0);
            component.shroudLineCount = Math.min(64, Math.max(0, n));
        }
        if (shroudLengthInput) {
            const value = this.parseNumericInput(shroudLengthInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.shroudLineLengthCm = Math.max(0, valueInM * 100);
        }
        if (shroudMaterialSelect) {
            component.shroudLineMaterial = shroudMaterialSelect.value;
        }
        
        this.editingInternalComponentId = null;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Shock Cord Parameter Modal
    private openShockCordParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('shockCordModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('shockCordModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('shockCordModalPositionSlider', 'shockCordModalPositionOffset', component.parentId, component);
                
                const lengthInput = document.getElementById('shockCordModalLength') as HTMLInputElement;
                const positionSlider = document.getElementById('shockCordModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('shockCordModalPositionOffset') as HTMLInputElement;
                const verticalSlider = document.getElementById('shockCordModalVerticalSlider') as HTMLInputElement;
                const verticalInput = document.getElementById('shockCordModalVerticalOffset') as HTMLInputElement;
                const notesInput = document.getElementById('shockCordModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('shockCordModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('shockCordModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('shockCordModalColorPicker') as HTMLInputElement;
                
                // Convert from cm to current unit system for display
                if (lengthInput) {
                    const lengthInM = component.length / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                }
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                // Convert verticalOffset from cm to current unit system for display
                if (verticalSlider || verticalInput) {
                    const verticalOffsetInCm = component.verticalOffset || 0;
                    const verticalOffsetInM = verticalOffsetInCm / 100; // cm to m
                    const convertedVerticalOffset = this.convertLengthFromMKS(verticalOffsetInM);
                    if (verticalSlider) verticalSlider.value = String(convertedVerticalOffset);
                    if (verticalInput) verticalInput.value = String(convertedVerticalOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                // Setup live updates
                this.setupShockCordLiveUpdates(component);
                
                this.setupSliderInputSync('shockCordModalPositionSlider', 'shockCordModalPositionOffset');
                this.setupSliderInputSync('shockCordModalVerticalSlider', 'shockCordModalVerticalOffset');
                this.setupShockCordParameterModalEvents();
                this.setupGenericTabEvents('shockCordModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupShockCordLiveUpdates(component: any): void {
        const lengthInput = document.getElementById('shockCordModalLength') as HTMLInputElement;
        const positionSlider = document.getElementById('shockCordModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('shockCordModalPositionOffset') as HTMLInputElement;
        const verticalSlider = document.getElementById('shockCordModalVerticalSlider') as HTMLInputElement;
        const verticalInput = document.getElementById('shockCordModalVerticalOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('shockCordModalParent') as HTMLSelectElement;

        if (lengthInput) lengthInput.oninput = () => {
            const value = this.parseNumericInput(lengthInput.value) || 7;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
            this.draw();
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (verticalSlider) verticalSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            const value = this.parseNumericInput(verticalSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.verticalOffset = valueInM * 100; // m to cm
            if (verticalInput) verticalInput.value = verticalSlider.value;
            this.draw();
        };

        if (verticalInput) verticalInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            const value = this.parseNumericInput(verticalInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.verticalOffset = valueInM * 100; // m to cm
            if (verticalSlider) verticalSlider.value = verticalInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('shockCordModalPositionSlider', 'shockCordModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('shockCordModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('shockCordModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('shockCordModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupShockCordParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeShockCordModalBtn');
        const saveBtn = document.getElementById('saveShockCordModalBtn');
        const cancelBtn = document.getElementById('cancelShockCordModalBtn');
        const modal = document.getElementById('shockCordModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('shockCordModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveShockCordParameters(); this.closeModal('shockCordModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('shockCordModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('shockCordModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveShockCordParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const lengthInput = document.getElementById('shockCordModalLength') as HTMLInputElement;
        const positionInput = document.getElementById('shockCordModalPositionOffset') as HTMLInputElement;
        const verticalInput = document.getElementById('shockCordModalVerticalOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('shockCordModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('shockCordModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('shockCordModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('shockCordModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to cm (internal storage)
        if (lengthInput) {
            const value = this.parseNumericInput(lengthInput.value) || 7;
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
        }
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (verticalInput) component.verticalOffset = this.parseNumericInput(verticalInput.value) || 0;
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Mass Component Parameter Modal
    private openMassComponentParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('massComponentModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('massComponentModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('massComponentModalPositionSlider', 'massComponentModalPositionOffset', component.parentId, component);
                
                const diameterInput = document.getElementById('massComponentModalDiameter') as HTMLInputElement;
                const lengthInput = document.getElementById('massComponentModalLength') as HTMLInputElement;
                const massInput = document.getElementById('massComponentModalMass') as HTMLInputElement;
                const positionSlider = document.getElementById('massComponentModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('massComponentModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('massComponentModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('massComponentModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('massComponentModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('massComponentModalColorPicker') as HTMLInputElement;
                
                // Use component values or defaults: diameter and length in cm, mass in g
                const defaultDiameter = component.diameter || 4; // Default 4 cm
                const defaultLength = component.length || 2; // Default 2 cm
                const defaultMass = component.mass || 75; // Default 75 g
                
                // Convert from cm to current unit system for display
                if (diameterInput) {
                    const diameterInM = defaultDiameter / 100; // cm to m
                    const convertedDiameter = this.convertLengthFromMKS(diameterInM);
                    diameterInput.value = convertedDiameter.toFixed(2);
                    // Ensure component has the value
                    if (!component.diameter) {
                        component.diameter = defaultDiameter;
                    }
                }
                if (lengthInput) {
                    const lengthInM = defaultLength / 100; // cm to m
                    const convertedLength = this.convertLengthFromMKS(lengthInM);
                    lengthInput.value = convertedLength.toFixed(2);
                    // Ensure component has the value
                    if (!component.length) {
                        component.length = defaultLength;
                    }
                }
                if (massInput) {
                    const massInKg = defaultMass / 1000; // g to kg
                    const convertedMass = this.convertMassFromMKS(massInKg);
                    massInput.value = convertedMass.toFixed(2);
                    // Ensure component has the value
                    if (!component.mass) {
                        component.mass = defaultMass;
                    }
                }
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                this.setupSliderInputSync('massComponentModalPositionSlider', 'massComponentModalPositionOffset');
                
                // Setup live updates
                this.setupMassComponentLiveUpdates(component);
                
                this.setupMassComponentParameterModalEvents();
                this.setupGenericTabEvents('massComponentModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupMassComponentLiveUpdates(component: any): void {
        const diameterInput = document.getElementById('massComponentModalDiameter') as HTMLInputElement;
        const lengthInput = document.getElementById('massComponentModalLength') as HTMLInputElement;
        const massInput = document.getElementById('massComponentModalMass') as HTMLInputElement;
        const positionSlider = document.getElementById('massComponentModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('massComponentModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('massComponentModalParent') as HTMLSelectElement;

        if (diameterInput) diameterInput.oninput = () => {
            const value = this.parseNumericInput(diameterInput.value) || 4;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.diameter = valueInM * 100; // m to cm
            this.draw();
        };

        if (lengthInput) lengthInput.oninput = () => {
            const value = this.parseNumericInput(lengthInput.value) || 2;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
            this.updateRocketInfo();
            this.draw();
        };

        if (massInput) massInput.oninput = () => {
            const value = this.parseNumericInput(massInput.value) || 75;
            // Convert from current unit system to g (internal storage)
            const valueInKg = this.convertMassToMKS(value);
            component.mass = valueInKg * 1000; // kg to g
            this.updateTotalRocketProperties();
            this.draw();
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('massComponentModalPositionSlider', 'massComponentModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('massComponentModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('massComponentModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('massComponentModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupMassComponentParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeMassComponentModalBtn');
        const saveBtn = document.getElementById('saveMassComponentModalBtn');
        const cancelBtn = document.getElementById('cancelMassComponentModalBtn');
        const modal = document.getElementById('massComponentModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('massComponentModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveMassComponentParameters(); this.closeModal('massComponentModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('massComponentModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('massComponentModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveMassComponentParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const diameterInput = document.getElementById('massComponentModalDiameter') as HTMLInputElement;
        const lengthInput = document.getElementById('massComponentModalLength') as HTMLInputElement;
        const massInput = document.getElementById('massComponentModalMass') as HTMLInputElement;
        const positionInput = document.getElementById('massComponentModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('massComponentModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('massComponentModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('massComponentModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('massComponentModalColorHex') as HTMLInputElement;
        
        // Convert from current unit system to cm (diameters, length) and g (mass) for internal storage
        if (diameterInput) {
            const value = this.parseNumericInput(diameterInput.value) || 4;
            const valueInM = this.convertLengthToMKS(value);
            component.diameter = valueInM * 100; // m to cm
        }
        if (lengthInput) {
            const value = this.parseNumericInput(lengthInput.value) || 2;
            const valueInM = this.convertLengthToMKS(value);
            component.length = valueInM * 100; // m to cm
        }
        if (massInput) {
            const value = this.parseNumericInput(massInput.value) || 75;
            const valueInKg = this.convertMassToMKS(value);
            component.mass = valueInKg * 1000; // kg to g
        }
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Avionics Part Parameter Modal
    private openAvionicsPartParameterModal(componentId: number): void {
        const component = this.internalComponents.find(c => c.id === componentId);
        if (!component) return;
        
        this.editingInternalComponentId = componentId;
        
        // Backup component state before opening modal
        this.editingInternalComponentBackup = JSON.parse(JSON.stringify(component));
        
        const modal = document.getElementById('avionicsPartModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.populateParentBodySelect('avionicsPartModalParent', component.parentId);
                
                // Update position slider limits based on parent body tube length and component position
                this.updatePositionSliderLimits('avionicsPartModalPositionSlider', 'avionicsPartModalPositionOffset', component.parentId, component);
                
                const nameInput = document.getElementById('avionicsPartModalName') as HTMLInputElement;
                const shapeSelect = document.getElementById('avionicsPartModalShape') as HTMLSelectElement;
                const widthInput = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
                const heightInput = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;
                const positionSlider = document.getElementById('avionicsPartModalPositionSlider') as HTMLInputElement;
                const positionInput = document.getElementById('avionicsPartModalPositionOffset') as HTMLInputElement;
                const notesInput = document.getElementById('avionicsPartModalNotes') as HTMLTextAreaElement;
                const useDefaultColorCheckbox = document.getElementById('avionicsPartModalUseDefaultColor') as HTMLInputElement;
                const colorHexInput = document.getElementById('avionicsPartModalColorHex') as HTMLInputElement;
                const colorPickerInput = document.getElementById('avionicsPartModalColorPicker') as HTMLInputElement;
                
                if (nameInput) nameInput.value = component.name || 'Aviyonik Parça';
                if (shapeSelect) shapeSelect.value = component.shape || 'rectangle';
                // Convert from cm to current unit system for display
                if (widthInput) {
                    const widthInM = (component.width || 5) / 100; // cm to m
                    const convertedWidth = this.convertLengthFromMKS(widthInM);
                    widthInput.value = convertedWidth.toFixed(2);
                }
                if (heightInput) {
                    const heightInM = (component.height || 5) / 100; // cm to m
                    const convertedHeight = this.convertLengthFromMKS(heightInM);
                    heightInput.value = convertedHeight.toFixed(2);
                }
                // Convert positionOffset from cm to current unit system for display
                // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
                // So we need to show the actual movement amount, not the stored value
                if (positionSlider || positionInput) {
                    const positionOffsetInCm = component.positionOffset || 0;
                    const actualMovementInCm = positionOffsetInCm * 0.5; // Apply offsetMultiplier
                    const actualMovementInM = actualMovementInCm / 100; // cm to m
                    const convertedPositionOffset = this.convertLengthFromMKS(actualMovementInM);
                    if (positionSlider) positionSlider.value = String(convertedPositionOffset);
                    if (positionInput) positionInput.value = String(convertedPositionOffset);
                }
                if (notesInput) notesInput.value = component.notes || '';
                
                // Populate color fields
                const defaultColor = this.getInternalComponentDefaultColor(component);
                const resolvedColor = this.resolveComponentColor(component.useDefaultColor, component.customColor, defaultColor);
                if (useDefaultColorCheckbox) useDefaultColorCheckbox.checked = component.useDefaultColor !== false;
                if (colorHexInput) colorHexInput.value = resolvedColor;
                if (colorPickerInput) colorPickerInput.value = resolvedColor;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = component.useDefaultColor !== false;
                    colorPickerInput.disabled = component.useDefaultColor !== false;
                }
                
                this.setupSliderInputSync('avionicsPartModalPositionSlider', 'avionicsPartModalPositionOffset');
                
                // Setup live updates
                this.setupAvionicsPartLiveUpdates(component);
                
                this.setupAvionicsPartParameterModalEvents();
                this.setupGenericTabEvents('avionicsPartModal', '.nose-cone-tab', '.nose-cone-tab-content');
                
                // Setup preview updates
                this.setupAvionicsModalPreview();
                this.updateAvionicsModalPreview();
            }, 0);
        }
    }

    private setupAvionicsPartLiveUpdates(component: any): void {
        const nameInput = document.getElementById('avionicsPartModalName') as HTMLInputElement;
        const shapeSelect = document.getElementById('avionicsPartModalShape') as HTMLSelectElement;
        const widthInput = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
        const heightInput = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;
        const positionSlider = document.getElementById('avionicsPartModalPositionSlider') as HTMLInputElement;
        const positionInput = document.getElementById('avionicsPartModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('avionicsPartModalParent') as HTMLSelectElement;

        if (nameInput) nameInput.oninput = () => {
            component.name = nameInput.value || 'Aviyonik Parça';
        };

        if (shapeSelect) shapeSelect.onchange = () => {
            component.shape = shapeSelect.value;
            this.draw();
        };

        if (widthInput) widthInput.oninput = () => {
            const value = this.parseNumericInput(widthInput.value) || 5;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.width = valueInM * 100; // m to cm
            this.draw();
        };

        if (heightInput) heightInput.oninput = () => {
            const value = this.parseNumericInput(heightInput.value) || 5;
            // Convert from current unit system to cm (internal storage)
            const valueInM = this.convertLengthToMKS(value);
            component.height = valueInM * 100; // m to cm
            this.draw();
        };

        if (positionSlider) positionSlider.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionSlider.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionInput) positionInput.value = positionSlider.value;
            this.draw();
        };

        if (positionInput) positionInput.oninput = () => {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            let value = this.parseNumericInput(positionInput.value) || 0;
            
            // Check min/max limits
            const minValue = positionInput.min ? parseFloat(positionInput.min) : -Infinity;
            const maxValue = positionInput.max ? parseFloat(positionInput.max) : Infinity;
            if (value < minValue) {
                value = minValue;
                positionInput.value = String(value);
            } else if (value > maxValue) {
                value = maxValue;
                positionInput.value = String(value);
            }
            
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
            if (positionSlider) positionSlider.value = positionInput.value;
            this.draw();
        };

        if (parentSelect) parentSelect.onchange = () => {
            component.parentId = parseInt(parentSelect.value) || 1;
            // Update position slider limits when parent changes
            this.updatePositionSliderLimits('avionicsPartModalPositionSlider', 'avionicsPartModalPositionOffset', component.parentId, component);
            this.draw();
        };

        // Color controls
        const useDefaultColorCheckbox = document.getElementById('avionicsPartModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('avionicsPartModalColorHex') as HTMLInputElement;
        const colorPickerInput = document.getElementById('avionicsPartModalColorPicker') as HTMLInputElement;

        if (useDefaultColorCheckbox) {
            useDefaultColorCheckbox.addEventListener('change', (e) => {
                const checkbox = e.target as HTMLInputElement;
                component.useDefaultColor = checkbox.checked;
                if (colorHexInput && colorPickerInput) {
                    colorHexInput.disabled = checkbox.checked;
                    colorPickerInput.disabled = checkbox.checked;
                }
                this.draw();
            });
        }

        if (colorHexInput) {
            colorHexInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorPickerInput) {
                    colorPickerInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }

        if (colorPickerInput) {
            colorPickerInput.addEventListener('input', (e) => {
                if (component.useDefaultColor) {
                    return;
                }
                const input = e.target as HTMLInputElement;
                const sanitized = this.sanitizeHexColor(input.value);
                if (!sanitized) {
                    return;
                }
                if (colorHexInput) {
                    colorHexInput.value = sanitized;
                }
                component.customColor = sanitized;
                this.draw();
            });
        }
    }

    private setupAvionicsModalPreview(): void {
        const shapeSelect = document.getElementById('avionicsPartModalShape') as HTMLSelectElement;
        const widthInput = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
        const heightInput = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;

        const updatePreview = () => this.updateAvionicsModalPreview();

        if (shapeSelect) shapeSelect.addEventListener('change', updatePreview);
        if (widthInput) widthInput.addEventListener('input', updatePreview);
        if (heightInput) heightInput.addEventListener('input', updatePreview);
    }

    private updateAvionicsModalPreview(): void {
        const canvas = document.getElementById('avionicsPartModalPreview') as HTMLCanvasElement | null;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const shapeSelect = document.getElementById('avionicsPartModalShape') as HTMLSelectElement;
        const widthInput = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
        const heightInput = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;

        const shape = shapeSelect?.value || 'rectangle';
        const width = Math.max(this.parseNumericInput(widthInput?.value) || 0.1, 0.1);
        const height = Math.max(this.parseNumericInput(heightInput?.value) || 0.1, 0.1);

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Background
        ctx.save();
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        const scale = Math.min((canvas.width * 0.65) / width, (canvas.height * 0.55) / height);
        const widthPx = width * scale;
        const heightPx = height * scale;

        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2.5);
        this.renderAvionicsShape(ctx, shape, widthPx, heightPx, {
            fillColor: 'rgba(255, 255, 255, 0)',
            strokeColor: '#5DADE2',
            lineWidth: 2.4
        });
        this.drawAvionicsPreviewDimensions(ctx, widthPx, heightPx, width, height);
        ctx.restore();
    }

    private setupAvionicsPartParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeAvionicsPartModalBtn');
        const saveBtn = document.getElementById('saveAvionicsPartModalBtn');
        const cancelBtn = document.getElementById('cancelAvionicsPartModalBtn');
        const modal = document.getElementById('avionicsPartModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('avionicsPartModal');
        if (saveBtn) saveBtn.onclick = () => { this.saveAvionicsPartParameters(); this.closeModal('avionicsPartModal'); };
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingInternalComponentChanges();
            this.closeModal('avionicsPartModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('avionicsPartModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    private saveAvionicsPartParameters(): void {
        if (!this.editingInternalComponentId) return;
        const component = this.internalComponents.find(c => c.id === this.editingInternalComponentId);
        if (!component) return;
        
        const nameInput = document.getElementById('avionicsPartModalName') as HTMLInputElement;
        const shapeSelect = document.getElementById('avionicsPartModalShape') as HTMLSelectElement;
        const widthInput = document.getElementById('avionicsPartModalWidth') as HTMLInputElement;
        const heightInput = document.getElementById('avionicsPartModalHeight') as HTMLInputElement;
        const positionInput = document.getElementById('avionicsPartModalPositionOffset') as HTMLInputElement;
        const parentSelect = document.getElementById('avionicsPartModalParent') as HTMLSelectElement;
        const notesInput = document.getElementById('avionicsPartModalNotes') as HTMLTextAreaElement;
        const useDefaultColorCheckbox = document.getElementById('avionicsPartModalUseDefaultColor') as HTMLInputElement;
        const colorHexInput = document.getElementById('avionicsPartModalColorHex') as HTMLInputElement;
        
        if (nameInput) component.name = nameInput.value || 'Aviyonik Parça';
        if (shapeSelect) component.shape = shapeSelect.value;
        // Convert from current unit system to cm (internal storage)
        if (widthInput) {
            const value = this.parseNumericInput(widthInput.value) || 5;
            const valueInM = this.convertLengthToMKS(value);
            component.width = valueInM * 100; // m to cm
        }
        if (heightInput) {
            const value = this.parseNumericInput(heightInput.value) || 5;
            const valueInM = this.convertLengthToMKS(value);
            component.height = valueInM * 100; // m to cm
        }
        if (positionInput) {
            // Convert from current unit system to cm (internal storage)
            // Note: In drawing, positionOffset is multiplied by 0.5 (offsetMultiplier)
            // So we need to store 2x the displayed value to get the correct movement
            const value = this.parseNumericInput(positionInput.value) || 0;
            const valueInM = this.convertLengthToMKS(value);
            component.positionOffset = (valueInM * 100) / 0.5; // m to cm, then divide by offsetMultiplier
        }
        if (parentSelect && parentSelect.value) component.parentId = parseInt(parentSelect.value);
        if (notesInput) component.notes = notesInput.value;
        if (useDefaultColorCheckbox) component.useDefaultColor = useDefaultColorCheckbox.checked;
        if (colorHexInput && !useDefaultColorCheckbox?.checked) {
            const sanitized = this.sanitizeHexColor(colorHexInput.value);
            if (sanitized) component.customColor = sanitized;
        }
        
        this.editingInternalComponentId = null;
        this.isNewlyAddedInternalComponent = false;
        this.renderInternalComponents();
        this.updateComponentTree();
        this.updateTotalRocketProperties();
        this.draw();
    }

    // Fin Parameter Modal
    private openFinParameterModal(finId: number): void {
        const fin = this.finsList.find(f => f.id === finId);
        if (!fin) return;
        
        this.editingFinId = finId;
        this.setActiveFinById(finId);
        
        // Reset flag if not set by add function (i.e., opening existing component)
        if (!this.isNewlyAddedFin) {
            this.isNewlyAddedFin = false;
        }
        
        // Backup fin state before opening modal
        this.editingFinBackup = JSON.parse(JSON.stringify(fin));
        
        // Show the fin parameter modal
        const modal = document.getElementById('finParameterModal');
        if (modal) {
            this.openFinOverlay(modal);
            
            setTimeout(() => {
                this.updateFinsUI();
                this.setupFinParameterModalEvents();
                this.setupGenericTabEvents('finParameterModal', '.nose-cone-tab', '.nose-cone-tab-content');
            }, 0);
        }
    }

    private setupFinParameterModalEvents(): void {
        const closeBtn = document.getElementById('closeFinParameterModalBtn');
        const saveBtn = document.getElementById('saveFinsBtn');
        const cancelBtn = document.getElementById('cancelFinParameterBtn');
        const modal = document.getElementById('finParameterModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) closeBtn.onclick = () => this.closeModal('finParameterModal');
        if (saveBtn) {
            saveBtn.onclick = () => {
                this.updateFinsProperties();
                this.updateComponentStatus('finsBox', 'finsStatus', true);
                this.updateComponentTree();
                this.isNewlyAddedFin = false;
                this.editingFinId = null;
                this.closeModal('finParameterModal');
            };
        }
        if (cancelBtn) cancelBtn.onclick = () => {
            this.cancelEditingFinChanges();
            this.closeModal('finParameterModal');
        };
        if (modal) modal.onclick = (e) => { if (e.target === modal) this.closeModal('finParameterModal'); };
        if (modalContent) this.makeModalDraggable(modalContent);
    }

    // Helper function to populate parent body select elements
    private populateParentBodySelect(selectId: string, currentParentId: number): void {
        const select = document.getElementById(selectId) as HTMLSelectElement;
        if (!select) return;
        
        const { html, selectedId } = this.buildBodySelectionOptions(currentParentId);
        select.innerHTML = html;
        
        if (selectedId !== null) {
            select.value = selectedId.toString();
        }
    }

    // Helper function to sync slider and number input
    private setupSliderInputSync(sliderId: string, inputId: string): void {
        const slider = document.getElementById(sliderId) as HTMLInputElement;
        const input = document.getElementById(inputId) as HTMLInputElement;
        
        if (slider && input) {
            slider.addEventListener('input', () => {
                input.value = slider.value;
            });
            input.addEventListener('input', () => {
                slider.value = input.value;
            });
        }
    }

    // Generic tab event setup for modals
    private setupGenericTabEvents(modalId: string, tabSelector: string, contentSelector: string): void {
        const modal = document.getElementById(modalId);
        if (!modal) return;

        const tabs = modal.querySelectorAll(tabSelector);
        const tabContents = modal.querySelectorAll(contentSelector);

        // Reset tabs - always activate first tab when modal opens
        tabs.forEach((t, index) => {
            t.classList.remove('active');
            if (index === 0) t.classList.add('active');
        });
        tabContents.forEach((content, index) => {
            content.classList.remove('active');
            if (index === 0) content.classList.add('active');
        });

        // Remove existing event listeners by cloning and replacing
        tabs.forEach(tab => {
            const newTab = tab.cloneNode(true) as Element;
            tab.parentNode?.replaceChild(newTab, tab);
        });

        // Re-query tabs after replacement
        const newTabs = modal.querySelectorAll(tabSelector);
        const newTabContents = modal.querySelectorAll(contentSelector);

        newTabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const targetTab = tab.getAttribute('data-tab');
                
                // Deactivate all tabs
                newTabs.forEach(t => t.classList.remove('active'));
                newTabContents.forEach(content => content.classList.remove('active'));
                
                // Activate selected tab
                tab.classList.add('active');
                const targetContent = modal.querySelector(`#tab-${targetTab}`);
                if (targetContent) {
                    targetContent.classList.add('active');
                }
            });
        });
    }

    // ========================================
    // TRAJECTORY ANALYSIS METHODS
    // ========================================

    private refreshTrajectorySimulationBindings(): void {
        const res = this.trajectoryResult;
        if (!res || res.t.length < 2) {
            this.trajectorySimulationForView = null;
            this.trajectoryRocketParamsForView = null;
            return;
        }
        const n = res.t.length;
        const velocity: number[] = new Array(n);
        const acceleration: number[] = new Array(n);
        for (let i = 0; i < n; i++) {
            velocity[i] = Math.hypot(res.Vx[i] ?? 0, res.Vy[i] ?? 0);
        }
        for (let i = 0; i < n; i++) {
            if (i === 0) {
                acceleration[i] = 0;
            } else {
                const dt = res.t[i] - res.t[i - 1];
                acceleration[i] = dt > 1e-9 ? (velocity[i] - velocity[i - 1]) / dt : 0;
            }
        }
        this.trajectorySimulationForView = {
            time: [...res.t],
            velocity,
            altitude: [...res.y],
            distance: [...res.x],
            acceleration
        };

        const lc = this.launchConditions || {
            altitudeGround: 970,
            latitudeDeg: 38.4,
            windSpeedAvg: 2.0,
            windSigma: 0.2,
            turbIntensityPct: 10,
            windDirDeg: 90,
            railLengthCm: 600,
            railAngleDeg: 5
        };
        const D = (this.bodyComponents.length > 0 ? this.bodyComponents[0].diameter : this.noseCone.diameter) / 100;
        const Ln = this.noseCone.length / 100;
        const LbodyCm = this.bodyComponents.reduce((t, c) => t + c.length, 0);
        const L_total = Ln + LbodyCm / 100;

        const m0kg = res.Mass[0] ?? 0;
        const totalWeightG = m0kg * 1000;

        const motorG = this.engine.totalWeight;
        const mStrG = totalWeightG - motorG;
        const mmTot = motorG / 1000;
        const mfTot = (this.engine.propellantWeight || 0) / 1000;
        const mDryMotor = Math.max(0, mmTot - mfTot);
        const meRok = Math.max(0, mStrG / 1000);

        let burnTime = this.engine.burnTime;
        if (this.engine.itkiEgrisi && this.engine.itkiEgrisi.length >= 1) {
            const sorted = [...this.engine.itkiEgrisi].sort((a, b) => a.zaman_s - b.zaman_s);
            burnTime = sorted[sorted.length - 1]?.zaman_s ?? burnTime;
        }

        this.trajectoryRocketParamsForView = {
            m_empty: meRok + mDryMotor,
            m_fuel: mfTot,
            T_max: this.engine.thrust,
            Cd: 0.5,
            d: Math.max(D, 1e-6),
            burn_time: burnTime,
            theta0_deg: lc.railAngleDeg,
            theta_end_deg: 0,
            t_pitch_start: 0,
            use_mach_cd: false,
            body_length: Math.max(L_total, 1e-6)
        };
    }

    openTrajectoryAnalysisModal(): void {
        const modal = document.getElementById('trajectoryAnalysisModal');
        if (modal) {
            this.openFinOverlay(modal);
        }
        try {
            if (!this.trajectoryResult) {
                this.updateTotalRocketProperties();
            }
            this.populateTrajectoryModalBody();
            this.refreshTrajectorySimulationBindings();
        } catch (e) {
            console.error('Trajectory calculation or populate error:', e);
            const listContainer = document.getElementById('trajectoryAnalysisList');
            if (listContainer) {
                listContainer.innerHTML =
                    `<p style="text-align: center; color: var(--text-secondary); padding: 2rem;">${this.translate.instant('designStudio.trajectoryModal.calcError')}</p>`;
            }
            const chartsWrap = document.getElementById('trajectoryAnalysisChartsWrap');
            if (chartsWrap) {
                chartsWrap.style.display = 'none';
            }
        }
        if (modal) {
            this.setupTrajectoryModalEvents();
        }
    }

    openTrajectory2dSimulationModal(): void {
        const modal = document.getElementById('trajectory2dSimulationModal');
        if (modal) {
            this.openFinOverlay(modal);
        }
        try {
            if (!this.trajectoryResult) {
                this.updateTotalRocketProperties();
            }
            this.refreshTrajectorySimulationBindings();
        } catch (e) {
            console.error('Trajectory 2D simulation calculation error:', e);
            this.trajectorySimulationForView = null;
            this.trajectoryRocketParamsForView = null;
        }
        if (modal) {
            this.setupTrajectory2dSimulationModalEvents();
        }
    }

    /** RK4 zaman serisi çok sık (dt=0.002); canvas için seyreltme. */
    private downsampleTrajectoryChartSeries(
        t: number[],
        yMks: number[],
        vx: number[],
        vy: number[],
        maxPoints: number
    ): { t: number[]; yMks: number[]; vMks: number[] } {
        const n = t.length;
        if (n === 0) {
            return { t: [], yMks: [], vMks: [] };
        }
        if (n <= maxPoints) {
            const vMks = vx.map((a, i) => Math.hypot(a, vy[i] ?? 0));
            return { t: [...t], yMks: [...yMks], vMks };
        }
        const step = Math.ceil(n / maxPoints);
        const outT: number[] = [];
        const outY: number[] = [];
        const outV: number[] = [];
        for (let i = 0; i < n; i += step) {
            outT.push(t[i]);
            outY.push(yMks[i]);
            outV.push(Math.hypot(vx[i], vy[i] ?? 0));
        }
        const last = n - 1;
        if (outT[outT.length - 1] !== t[last]) {
            outT.push(t[last]);
            outY.push(yMks[last]);
            outV.push(Math.hypot(vx[last], vy[last] ?? 0));
        }
        return { t: outT, yMks: outY, vMks: outV };
    }

    private readCssColorVar(name: string, fallback: string): string {
        const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return raw || fallback;
    }

    /**
     * Trajectory Analysis modalı: zaman (s) – seri (seçili birimde yükseklik veya hız).
     * Veri kaynağı: runTrajectoryRk4 ile aynı t, y, Vx, Vy dizileri.
     */
    private drawTrajectoryModalTimeSeriesChart(
        canvas: HTMLCanvasElement,
        timeS: number[],
        values: number[],
        xAxisLabel: string,
        yAxisLabel: string,
        lineColor: string,
        chartOpts?: { yMin?: number; yMax?: number; refLines?: { y: number; color: string; dash?: number[] }[] }
    ): void {
        const parent = canvas.parentElement;
        if (!parent || timeS.length === 0 || values.length === 0 || timeS.length !== values.length) {
            return;
        }
        const rect = parent.getBoundingClientRect();
        const cssW = Math.max(120, Math.floor(rect.width));
        const cssH = Math.max(100, Math.floor(rect.height));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        /* Sol: eksen adı (döndürülmüş) + sayısal tikler ayrı şeritlerde; alt: zaman rakamları / "Time (s)" ayrı satırlar */
        const padYTitle = 22;
        const padYTicks = 50;
        const padL = padYTitle + padYTicks;
        const padR = 12;
        const padT = 12;
        const padBXTick = 22;
        const padBXTitle = 16;
        const padB = padBXTick + padBXTitle;
        const plotW = cssW - padL - padR;
        const plotH = cssH - padT - padB;
        if (plotW < 20 || plotH < 20) return;

        const t0 = timeS[0];
        const t1 = timeS[timeS.length - 1];
        let vmin = Infinity;
        let vmax = -Infinity;
        for (const v of values) {
            if (v < vmin) vmin = v;
            if (v > vmax) vmax = v;
        }
        if (!isFinite(vmin) || !isFinite(vmax)) return;
        if (chartOpts?.yMin != null && chartOpts?.yMax != null) {
            vmin = chartOpts.yMin;
            vmax = chartOpts.yMax;
        } else {
            if (Math.abs(vmax - vmin) < 1e-12) {
                vmin -= 1;
                vmax += 1;
            }
            const vPad = (vmax - vmin) * 0.06;
            vmin -= vPad;
            vmax += vPad;
        }

        const grid = this.readCssColorVar('--border-color', 'rgba(128,128,128,0.35)');
        const text = this.readCssColorVar('--text-secondary', '#94a3b8');
        const bg = this.readCssColorVar('--bg-tertiary', '#1e293b');

        ctx.fillStyle = bg;
        ctx.fillRect(padL, padT, plotW, plotH);

        const xMap = (t: number) => padL + ((t - t0) / (t1 - t0 || 1)) * plotW;
        const yMap = (v: number) => padT + plotH - ((v - vmin) / (vmax - vmin || 1)) * plotH;

        ctx.strokeStyle = grid;
        ctx.lineWidth = 1;
        const nx = Math.min(4, Math.max(3, Math.floor(plotW / 90)));
        const ny = 4;
        for (let i = 0; i <= nx; i++) {
            const x = padL + (plotW * i) / nx;
            ctx.beginPath();
            ctx.moveTo(x, padT);
            ctx.lineTo(x, padT + plotH);
            ctx.stroke();
        }
        for (let j = 0; j <= ny; j++) {
            const y = padT + (plotH * j) / ny;
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(padL + plotW, y);
            ctx.stroke();
        }

        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(xMap(timeS[0]), yMap(values[0]));
        for (let i = 1; i < timeS.length; i++) {
            ctx.lineTo(xMap(timeS[i]), yMap(values[i]));
        }
        ctx.stroke();

        if (chartOpts?.refLines) {
            for (const rl of chartOpts.refLines) {
                ctx.save();
                ctx.strokeStyle = rl.color;
                ctx.setLineDash(rl.dash || [6, 4]);
                ctx.lineWidth = 1;
                const y = yMap(rl.y);
                ctx.beginPath();
                ctx.moveTo(padL, y);
                ctx.lineTo(padL + plotW, y);
                ctx.stroke();
                ctx.restore();
            }
        }

        const plotBottom = padT + plotH;
        const tickFont = '10px system-ui, sans-serif';
        const axisTitleFont = '11px system-ui, sans-serif';

        ctx.fillStyle = text;
        ctx.font = tickFont;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const tickX = padL - 4;
        for (let j = 0; j <= ny; j++) {
            const v = vmin + ((vmax - vmin) * (ny - j)) / ny;
            const y = padT + (plotH * j) / ny;
            const label =
                Math.abs(v) >= 1000 ? v.toExponential(1) : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1);
            ctx.fillText(label, tickX, y);
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const xTickY = plotBottom + 4;
        for (let i = 0; i <= nx; i++) {
            const t = t0 + ((t1 - t0) * i) / nx;
            const x = padL + (plotW * i) / nx;
            const label = t < 10 ? t.toFixed(2) : t.toFixed(1);
            ctx.fillText(label, x, xTickY);
        }

        ctx.font = axisTitleFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(xAxisLabel, padL + plotW / 2, cssH - 4);

        ctx.save();
        ctx.font = axisTitleFont;
        ctx.translate(padYTitle / 2, padT + plotH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(yAxisLabel, 0, 0);
        ctx.restore();
    }

    private renderTrajectoryAnalysisCharts(
        res: NonNullable<RocketDesignerComponent['trajectoryResult']>
    ): void {
        const maxPts = 900;
        const ds = this.downsampleTrajectoryChartSeries(res.t, res.y, res.Vx, res.Vy, maxPts);
        if (ds.t.length === 0) return;

        const unitInfo = this.getUnitSystemInfo();
        const altDisp = ds.yMks.map(h => this.convertLengthFromMKS(h));
        const velDisp = ds.vMks.map(v =>
            this.unitSystemService.convertVelocityFromMKS(v, this.getCurrentUnitSystem())
        );

        const xLabel = this.translate.instant('designStudio.trajectoryModal.axisTime');
        const yAltLabel = `${this.translate.instant('designStudio.trajectoryModal.axisAltitude')} (${unitInfo.lengthSymbol})`;
        const yVelLabel = `${this.translate.instant('designStudio.trajectoryModal.axisVelocity')} (${unitInfo.velocitySymbol})`;
        const lineColor = this.readCssColorVar('--primary-color', '#3b82f6');

        const cAlt = document.getElementById('trajectoryChartAltitudeTime') as HTMLCanvasElement | null;
        const cVel = document.getElementById('trajectoryChartVelocityTime') as HTMLCanvasElement | null;
        if (cAlt) {
            this.drawTrajectoryModalTimeSeriesChart(cAlt, ds.t, altDisp, xLabel, yAltLabel, lineColor);
        }
        if (cVel) {
            this.drawTrajectoryModalTimeSeriesChart(cVel, ds.t, velDisp, xLabel, yVelLabel, lineColor);
        }
    }

    private populateTrajectoryModalBody(): void {
        const chartsWrap = document.getElementById('trajectoryAnalysisChartsWrap');
        if (chartsWrap) {
            chartsWrap.style.display = 'none';
        }

        const listContainer = document.getElementById('trajectoryAnalysisList');
        if (!listContainer) return;

        const res = this.trajectoryResult;

        const rowHtml = (label: string, value: string) => `
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                        <span style="font-weight: 500;">${label}</span>
                        <span style="font-weight: 600; color: var(--primary-color);">${value}</span>
                    </div>`;

        if (!res) {
            listContainer.innerHTML =
                `<p style="text-align: center; color: var(--text-secondary); padding: 2rem;">${this.translate.instant('designStudio.trajectoryModal.missingMotor')}</p>`;
            return;
        }

        let html = '<div style="display: flex; flex-direction: column; gap: 0.5rem; width: 100%;">';
        html += rowHtml(this.translate.instant('designStudio.trajectoryModal.railExitVelocity'), this.formatVelocity(res.railExitVelocity, 2));
        html += rowHtml(this.translate.instant('designStudio.trajectoryModal.maxMach'), res.maxMach.toFixed(2));
        html += rowHtml(this.translate.instant('designStudio.trajectoryModal.apogee'), this.formatLength(res.apogee));
        html += rowHtml(this.translate.instant('designStudio.trajectoryModal.maxVelocity'), this.formatVelocity(res.maxVelocity, 1));
        html += '</div>';
        listContainer.innerHTML = html;

        if (chartsWrap) {
            chartsWrap.style.display = 'block';
            requestAnimationFrame(() => {
                this.renderTrajectoryAnalysisCharts(res);
            });
        }
    }

    private setupTrajectoryModalEvents(): void {
        const closeBtn = document.getElementById('closeTrajectoryModalBtn');
        const modal = document.getElementById('trajectoryAnalysisModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('trajectoryAnalysisModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('trajectoryAnalysisModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private setupTrajectory2dSimulationModalEvents(): void {
        const closeBtn = document.getElementById('closeTrajectory2dSimulationModalBtn');
        const modal = document.getElementById('trajectory2dSimulationModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('trajectory2dSimulationModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('trajectory2dSimulationModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    openWeightSummaryModal(): void {
        const modal = document.getElementById('weightSummaryModal');
        if (modal) {
            this.openFinOverlay(modal);
            this.setupWeightSummaryModalEvents();
            this.populateWeightSummary();
        }
    }

    private setupWeightSummaryModalEvents(): void {
        const closeBtn = document.getElementById('closeWeightSummaryModalBtn');
        const modal = document.getElementById('weightSummaryModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('weightSummaryModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('weightSummaryModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private getAllPartsWeights(): Array<{name: string, weight: number}> {
        const parts: Array<{name: string, weight: number}> = [];

        // Nose Cone
        const noseConeVolume = this.calculateNoseConeVolume();
        const noseConeMaterialProps = this.getMaterialProperties(this.noseCone.material);
        const noseConeWeight = noseConeVolume * noseConeMaterialProps.density;
        parts.push({ name: this.translate.instant('designStudio.noseCone'), weight: noseConeWeight });

        // Body Components
        this.bodyComponents.forEach((component, index) => {
            let componentVolume = 0;
            if (component.type === 'bodyTube') {
                componentVolume = this.calculateBodyTubeVolume(component);
            } else if (component.type === 'transition') {
                componentVolume = this.calculateTransitionVolume(component);
            }
            
            const componentMaterialProps = this.getMaterialProperties(component.material);
            const componentWeight = componentVolume * componentMaterialProps.density;
            
            const componentName = component.type === 'bodyTube'
                ? this.translate.instant('designStudio.bodyTubeNumbered', { n: index + 1 })
                : this.translate.instant('designStudio.transitionNumbered', { n: index + 1 });
            parts.push({ name: componentName, weight: componentWeight });
        });

        // Fins
        if (this.finsList.length > 0) {
            this.finsList.forEach((fin, index) => {
                let finArea = 0;
                
                if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                    let area = 0;
                    for (let i = 0; i < fin.customPoints.length; i++) {
                        const j = (i + 1) % fin.customPoints.length;
                        area += fin.customPoints[i].x * fin.customPoints[j].y;
                        area -= fin.customPoints[j].x * fin.customPoints[i].y;
                    }
                    finArea = Math.abs(area) / 2;
                } else {
                    finArea = (fin.rootChord + fin.tipChord) / 2 * fin.height;
                }
                
                const finVolumePerFin = finArea * (fin.thickness / 10);
                const materialProps = this.getMaterialProperties(fin.material);
                const singleFinWeight = finVolumePerFin * materialProps.density;
                const totalFinWeight = singleFinWeight * fin.count;
                
                const finName = this.finsList.length === 1
                    ? this.translate.instant('designStudio.weightSummary.finsOneType', { count: fin.count })
                    : this.translate.instant('designStudio.weightSummary.finSetNumbered', { n: index + 1, count: fin.count });
                parts.push({ name: finName, weight: totalFinWeight });
            });
        }

        // Engine
        parts.push({ name: this.translate.instant('designStudio.engineDefault'), weight: this.engine.totalWeight });

        // Internal Components
        this.internalComponents.forEach(component => {
            let componentWeight = 0;
            let componentVolume = 0;
            
            switch (component.type) {
                case 'innerTube':
                    componentVolume = this.calculateInnerTubeVolume(component);
                    const innerTubeMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * innerTubeMaterialProps.density;
                    break;
                case 'bulkhead':
                    componentVolume = this.calculateBulkheadVolume(component);
                    const bulkheadMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * bulkheadMaterialProps.density;
                    break;
                case 'engineBlock':
                    componentVolume = this.calculateEngineBlockVolume(component);
                    const engineBlockMaterialProps = this.getMaterialProperties(component.material);
                    componentWeight = componentVolume * engineBlockMaterialProps.density;
                    break;
                case 'parachute':
                    componentWeight = this.getParachuteTotalMassGrams(component);
                    break;
                case 'shockCord':
                    // Şok kordonu için ağırlık hesaplaması
                    const shockCordLength = component.length || 0; // cm
                    const shockCordDiameter = 0.3; // cm (3mm tipik şok kordonu çapı)
                    const shockCordRadius = shockCordDiameter / 2;
                    componentVolume = Math.PI * shockCordRadius * shockCordRadius * shockCordLength;
                    const shockCordDensity = 1.15; // g/cm³ (Nylon yoğunluğu)
                    componentWeight = componentVolume * shockCordDensity;
                    break;
                case 'massComponent':
                    // Kütle bileşeni için sadece kütle kullanılır (hacim hesaplanmaz)
                    componentWeight = component.mass || 0;
                    break;
                case 'avionicsPart':
                    // Aviyonik parça için ağırlık hesaplaması
                    const avionicsWidth = component.width || 0; // cm
                    const avionicsHeight = component.height || 0; // cm
                    const avionicsThickness = 0.2; // cm (2mm varsayılan PCB kalınlığı)
                    
                    // Şekle göre alan hesaplama
                    let avionicsArea = 0;
                    if (component.shape === 'rectangle' || component.shape === 'square') {
                        avionicsArea = avionicsWidth * avionicsHeight;
                    } else if (component.shape === 'circle') {
                        const radius = Math.min(avionicsWidth, avionicsHeight) / 2;
                        avionicsArea = Math.PI * radius * radius;
                    } else if (component.shape === 'triangle') {
                        avionicsArea = (avionicsWidth * avionicsHeight) / 2;
                    } else if (component.shape === 'pentagon') {
                        // Düzenli beşgen alanı: (1/4) * √(5(5+2√5)) * a², a = kenar uzunluğu
                        const side = Math.min(avionicsWidth, avionicsHeight);
                        avionicsArea = 0.25 * Math.sqrt(5 * (5 + 2 * Math.sqrt(5))) * side * side;
                    } else if (component.shape === 'hexagon') {
                        // Düzenli altıgen alanı: (3√3/2) * a², a = kenar uzunluğu
                        const side = Math.min(avionicsWidth, avionicsHeight);
                        avionicsArea = (3 * Math.sqrt(3) / 2) * side * side;
                    } else {
                        // Varsayılan: dikdörtgen
                        avionicsArea = avionicsWidth * avionicsHeight;
                    }
                    
                    componentVolume = avionicsArea * avionicsThickness;
                    const avionicsDensity = 1.5; // g/cm³ (PCB + elektronik bileşenler ortalama yoğunluğu)
                    componentWeight = componentVolume * avionicsDensity;
                    break;
            }
            
            if (componentWeight > 0) {
                // Get component name with fallback to default names
                let componentName = component.name;
                if (!componentName || componentName.trim().length === 0) {
                    switch (component.type) {
                        case 'innerTube':
                            componentName = this.translate.instant('designStudio.internal.innerTube');
                            break;
                        case 'bulkhead':
                            componentName = this.translate.instant('designStudio.internal.bulkhead');
                            break;
                        case 'engineBlock':
                            componentName = this.translate.instant('designStudio.internal.engineBlock');
                            break;
                        case 'parachute':
                            componentName = this.translate.instant('designStudio.internal.parachute');
                            break;
                        case 'shockCord':
                            componentName = this.translate.instant('designStudio.internal.shockCord');
                            break;
                        case 'massComponent':
                            componentName = this.translate.instant('designStudio.internal.massComponent');
                            break;
                        case 'avionicsPart':
                            componentName = this.translate.instant('designStudio.internal.avionicsPart');
                            break;
                        default:
                            componentName = component.type || this.translate.instant('designStudio.internal.unknown');
                    }
                }
                parts.push({ name: componentName, weight: componentWeight });
            }
        });

        return parts;
    }

    private populateWeightSummary(): void {
        const parts = this.getAllPartsWeights();
        const listContainer = document.getElementById('weightSummaryList');
        const totalElement = document.getElementById('weightSummaryTotal');
        
        if (!listContainer) return;

        let totalWeightG = 0;
        let html = '';
        const unitInfo = this.getUnitSystemInfo();

        if (parts.length === 0) {
            html = `<p style="text-align: center; color: var(--text-secondary); padding: 2rem;">${this.translate.instant('designStudio.weightSummary.empty')}</p>`;
        } else {
            html = '<div style="display: flex; flex-direction: column; gap: 0.5rem; width: 100%;">';
            
            parts.forEach(part => {
                totalWeightG += part.weight; // weight is in grams
                // Convert from grams to current unit system
                const weightInKg = part.weight / 1000; // g to kg
                const convertedWeight = this.convertMassFromMKS(weightInKg);
                html += `
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                        <span style="font-weight: 500;">${part.name}</span>
                        <span style="font-weight: 600; color: var(--primary-color);">${convertedWeight.toFixed(2)} ${unitInfo.massSymbol}</span>
                    </div>
                `;
            });
            
            html += '</div>';
        }

        listContainer.innerHTML = html;
        
        if (totalElement) {
            // Convert total weight from grams to current unit system
            const totalWeightInKg = totalWeightG / 1000; // g to kg
            const convertedTotalWeight = this.convertMassFromMKS(totalWeightInKg);
            totalElement.textContent = `${convertedTotalWeight.toFixed(2)} ${unitInfo.massSymbol}`;
        }
    }

    // ========================================
    // CD ANALYSIS METHODS (Flight Simulation)
    // ========================================

    openCdAnalysisModal(): void {
        const modal = document.getElementById('cdAnalysisModal');
        if (modal) {
            this.openFinOverlay(modal);
            this.setupCdAnalysisModalEvents();
            
            // Auto-calculate on open
            this.runCdAnalysis();
        }
    }

    private setupCdAnalysisModalEvents(): void {
        const closeBtn = document.getElementById('closeCdAnalysisModalBtn');
        const modal = document.getElementById('cdAnalysisModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('cdAnalysisModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('cdAnalysisModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private runCdAnalysis(): void {
        try {
            // Extract rocket parameters
            const params = this.getCdAnalysisParams();
            
            // Run CD analysis calculation
            const results = this.calculateCdAnalysis(params);
            
            // Update stats display
            this.updateCdAnalysisStats(results);
        } catch (error) {
            console.error('CD Analysis calculation error:', error);
        }
    }

    private getCdAnalysisParams(): any {
        // Calculate total rocket length
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        const L_roket = (this.noseCone.length + bodyComponentsLength) / 100; // cm to m
        
        // Get diameter (from first body tube or nose cone)
        let D_govde = this.noseCone.diameter / 100; // cm to m
        if (this.bodyComponents.length > 0) {
            D_govde = this.bodyComponents[0].diameter / 100; // cm to m
        }
        
        // Nose length
        const L_nose = this.noseCone.length / 100; // cm to m
        
        // Map nose shape to MATLAB format
        let burun_tipi = 'ogive';
        const shapeMap: { [key: string]: string } = {
            'conical': 'conic',
            'ogive': 'ogive',
            'parabolic': 'parabolic',
            'haack': 'haack'
        };
        burun_tipi = shapeMap[this.noseCone.shape] || 'ogive';
        
        // Fin parameters (use first fin set)
        let N_kanat = 4;
        let L_kanat = 0.12; // m
        let W_kanat = 0.06; // m
        let T_chord = 0.003; // m
        
        if (this.finsList.length > 0 && this.finsList[0]) {
            const fin = this.finsList[0];
            N_kanat = fin.count || 4;
            L_kanat = fin.height / 100; // cm to m
            W_kanat = ((fin.rootChord + fin.tipChord) / 2) / 100; // average chord, cm to m
            T_chord = (fin.thickness / 10) / 100; // mm to cm to m
        }
        
        // Engine parameters
        const m0 = (this.engine?.totalWeight || 0) / 1000; // g to kg
        const mf = Math.max(0, m0 - ((this.engine?.propellantWeight || 0) / 1000)); // g to kg
        const T_itki = this.engine?.thrust || 0; // N
        const t_yanma = this.engine?.burnTime || 4.5; // s
        
        return {
            L_roket,
            D_govde,
            L_nose,
            burun_tipi,
            N_kanat,
            L_kanat,
            W_kanat,
            T_chord,
            m0,
            mf,
            T_itki,
            t_yanma
        };
    }

    private calculateCdAnalysis(params: any): any {
        const {
            L_roket,
            D_govde,
            L_nose,
            burun_tipi,
            N_kanat,
            L_kanat,
            W_kanat,
            T_chord,
            m0,
            mf,
            T_itki,
            t_yanma
        } = params;
        
        const R = D_govde / 2;
        const A_ref = (Math.PI / 4) * D_govde * D_govde;
        const Re_earth = 6371000;
        const S_fin = L_kanat * W_kanat;
        
        // Simulation settings
        const dt = 0.01;
        const t_max = 40;
        const t: number[] = [];
        for (let i = 0; i <= t_max / dt; i++) {
            t.push(i * dt);
        }
        const N = t.length;
        
        const v: number[] = new Array(N).fill(0);
        const h: number[] = new Array(N).fill(0);
        const CD_tot: number[] = new Array(N).fill(0);
        const Mach_val: number[] = new Array(N).fill(0);
        
        v[0] = 0.1;
        h[0] = 0;
        
        // Flight loop
        let lastIndex = N - 1;
        for (let i = 0; i < N - 1; i++) {
            const [T_h, a, rho, mu] = this.atmosfer_modeli(h[i]);
            const Mach = Math.max(v[i] / a, 0.01);
            Mach_val[i] = Mach;
            const Re = (rho * v[i] * L_roket) / mu;
            
            const fineness = L_nose / D_govde;
            
            // Nose library calculations
            let S_wet_nose = 0;
            let K_drag = 1.0;
            
            switch (burun_tipi) {
                case 'conic':
                    S_wet_nose = Math.PI * R * Math.sqrt(R * R + L_nose * L_nose);
                    K_drag = 1.0;
                    break;
                case 'ogive':
                    S_wet_nose = 2 * Math.PI * (R * R + L_nose * L_nose) * 
                        (L_nose / Math.sqrt(R * R + L_nose * L_nose) - 
                         (R / L_nose) * Math.asin(L_nose / Math.sqrt(R * R + L_nose * L_nose)));
                    K_drag = 0.82;
                    break;
                case 'parabolic':
                    S_wet_nose = (2 * Math.PI * R / (3 * L_nose * L_nose)) * 
                        (Math.pow(R * R + L_nose * L_nose, 1.5) - R * R * R);
                    K_drag = 0.88;
                    break;
                case 'haack':
                    S_wet_nose = Math.PI * R * L_nose;
                    K_drag = 0.75;
                    break;
                case 'custom':
                    const dx = L_nose / 100;
                    const x_v: number[] = [];
                    for (let j = 0; j <= 100; j++) {
                        x_v.push(j * dx);
                    }
                    const n_custom = 0.75;
                    const y_v = x_v.map(x => R * Math.pow(x / L_nose, n_custom));
                    const dy: number[] = [];
                    for (let j = 0; j < y_v.length - 1; j++) {
                        dy.push(y_v[j + 1] - y_v[j]);
                    }
                    const ds = dy.map((d, idx) => Math.sqrt(dx * dx + d * d));
                    S_wet_nose = ds.reduce((sum, ds_val, idx) => 
                        sum + 2 * Math.PI * y_v[idx] * ds_val, 0);
                    K_drag = 0.8 + (n_custom - 0.5) * 0.4;
                    break;
            }
            
            // A. Body friction
            const Cf = (Re > 1000) 
                ? (0.074 / Math.pow(Re, 0.2)) * Math.pow(1 + 0.12 * Mach * Mach, -0.5)
                : (1.328 / Math.sqrt(Re + 1));
            const S_wet_body = (Math.PI * D_govde * (L_roket - L_nose)) + S_wet_nose;
            const CD_skin = Cf * (1 + 1.5 / Math.pow(fineness, 1.5)) * (S_wet_body / A_ref);
            
            // B. Nose drag
            let CD_nose = 0;
            if (Mach <= 0.8) {
                CD_nose = 0.012 * Math.pow(fineness, -0.5) * K_drag;
            } else if (Mach < 1.2) {
                CD_nose = (0.05 + 1.5 * Math.pow(Mach - 0.83, 1.6)) * K_drag;
            } else {
                const theta_eff = Math.atan(0.5 / fineness) * K_drag;
                CD_nose = (2.1 * Math.sin(theta_eff) * Math.sin(theta_eff)) + 0.5 / (Mach * Mach);
            }
            
            // C. Fins and D. Base drag
            const K_wb = 1 + 0.5 * (D_govde / (2 * L_kanat + D_govde));
            const CD_fins = K_wb * Cf * (1 + 2 * (T_chord / W_kanat)) * ((2 * S_fin * N_kanat) / A_ref);
            const CD_base = (t[i] <= t_yanma)
                ? 0.02
                : ((Mach < 1)
                    ? (0.12 + 0.13 * Math.pow(Mach, 4))
                    : (0.25 / Mach));
            
            const CD_inst = CD_skin + CD_nose + CD_fins + CD_base;
            if (i === 0) {
                CD_tot[i] = CD_inst;
            }
            CD_tot[i + 1] = 0.2 * CD_inst + 0.8 * CD_tot[i];
            
            // Physics engine
            const m_inst = Math.max(mf, m0 - ((m0 - mf) / t_yanma) * t[i]);
            const g_h = 9.80665 * Math.pow(Re_earth / (Re_earth + h[i]), 2);
            const F_drag = 0.5 * rho * v[i] * v[i] * A_ref * CD_tot[i + 1];
            const F_thrust = (t[i] <= t_yanma) ? T_itki : 0;
            
            const a_roket = (F_thrust - F_drag - m_inst * g_h) / m_inst;
            v[i + 1] = Math.max(v[i] + a_roket * dt, 0);
            h[i + 1] = h[i] + v[i] * dt;
            
            if (h[i + 1] < 0 && t[i] > 2) {
                lastIndex = i;
                break;
            }
        }
        
        // Analysis outputs
        // MATLAB'da: plot(Mach_val(1:i), CD_tot(1:i))
        // MATLAB 1-indexed: 
        //   - i=1..N-1 iterasyonları
        //   - Mach_val(i) i. iterasyonda hesaplanıyor
        //   - CD_tot(i+1) i. iterasyonda hesaplanıyor (smoothing ile)
        //   - Grafikte: Mach_val(1:i) ve CD_tot(1:i) kullanılıyor
        //   - CD_tot(1) başlangıç değeri (i=0 için CD_inst), CD_tot(2..i+1) hesaplanan
        
        // JavaScript 0-indexed:
        //   - i=0..N-2 iterasyonları (lastIndex = N-2)
        //   - Mach_val[i] i. iterasyonda hesaplanıyor
        //   - CD_tot[i+1] i. iterasyonda hesaplanıyor
        //   - Grafik için: Mach_val[0..lastIndex] ve CD_tot[0..lastIndex] kullanmalıyız
        //   - CD_tot[0] başlangıç değeri, CD_tot[1..lastIndex+1] hesaplanan
        
        // MATLAB'da grafik: Mach_val(1:i) ve CD_tot(1:i) - her ikisi de i uzunluğunda
        // JavaScript'te: Mach_val[0..lastIndex] ve CD_tot[0..lastIndex] - her ikisi de lastIndex+1 uzunluğunda
        
        const machForPlot: number[] = [];
        const cdForPlot: number[] = [];
        
        // MATLAB'da CD_tot(1:i) kullanılıyor, bu CD_tot[0..lastIndex] demek JavaScript'te
        // Mach_val(1:i) kullanılıyor, bu Mach_val[0..lastIndex] demek JavaScript'te
        for (let i = 0; i <= lastIndex; i++) {
            machForPlot.push(Mach_val[i]);
            cdForPlot.push(CD_tot[i]);
        }
        
        const subsonicCDs: number[] = [];
        const transonicCDs: number[] = [];
        
        for (let i = 0; i < machForPlot.length; i++) {
            const mach = machForPlot[i];
            if (mach > 0.1 && mach < 0.8) {
                subsonicCDs.push(cdForPlot[i]);
            }
            if (mach >= 0.8 && mach <= 1.2) {
                transonicCDs.push(cdForPlot[i]);
            }
        }
        
        const cdSubsonic = subsonicCDs.length > 0 
            ? subsonicCDs.reduce((sum, cd) => sum + cd, 0) / subsonicCDs.length 
            : 0;
        const cdTransonic = transonicCDs.length > 0 
            ? Math.max(...transonicCDs) 
            : 0;
        
        return {
            Mach_val: machForPlot,
            CD_tot: cdForPlot,
            burun_tipi: burun_tipi.toUpperCase(),
            fineness_ratio: L_roket / D_govde,
            cdSubsonic: cdSubsonic || 0,
            cdTransonic: cdTransonic || 0,
            maxAltitude: Math.max(...h.slice(0, lastIndex + 1)),
            maxMach: Math.max(...machForPlot)
        };
    }

    private atmosfer_modeli(h: number): [number, number, number, number] {
        const T = Math.max(288.15 - 0.0065 * h, 216.65);
        const a = Math.sqrt(1.4 * 287.05 * T);
        const rho = (101325 * Math.pow(T / 288.15, 5.2559)) / (287.05 * T);
        const mu = 1.458e-6 * Math.pow(T, 1.5) / (T + 110.4);
        return [T, a, rho, mu];
    }

    private updateCdAnalysisStats(results: any): void {
        const resultsContainer = document.getElementById('cdAnalysisResults');
        if (!resultsContainer) return;
        
        let html = '<div style="display: flex; flex-direction: column; gap: 0.5rem; width: 100%;">';
        
        // Seçilen Burun Tipi
        html += `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                <span style="font-weight: 500;">Seçilen Burun Tipi</span>
                <span style="font-weight: 600; color: var(--primary-color);">${results.burun_tipi}</span>
            </div>
        `;
        
        // Ortalama CD (Subsonic)
        html += `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                <span style="font-weight: 500;">Ortalama CD (Subsonic)</span>
                <span style="font-weight: 600; color: var(--primary-color);">${results.cdSubsonic.toFixed(4)}</span>
            </div>
        `;
        
        // Maksimum CD (Transonic)
        const transonicValue = results.cdTransonic > 0 ? results.cdTransonic.toFixed(4) : '--';
        html += `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                <span style="font-weight: 500;">Maksimum CD (Transonic)</span>
                <span style="font-weight: 600; color: var(--primary-color);">${transonicValue}</span>
            </div>
        `;
        
        html += '</div>';
        
        resultsContainer.innerHTML = html;
    }

    private drawCdAnalysisChart(results: any): void {
        const canvas = document.getElementById('cdMachChart') as HTMLCanvasElement;
        if (!canvas) {
            console.warn('Canvas not found: cdMachChart');
            return;
        }
        
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        const width = 760;
        const height = 360;
        
        canvas.width = width * window.devicePixelRatio;
        canvas.height = height * window.devicePixelRatio;
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
        
        const padding = { top: 30, right: 20, bottom: 50, left: 70 };
        const chartWidth = width - padding.left - padding.right;
        const chartHeight = height - padding.top - padding.bottom;
        
        // Clear canvas
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-secondary').trim() || '#1a1a2e';
        ctx.fillRect(0, 0, width, height);
        
        const { Mach_val, CD_tot } = results;
        
        // Find data ranges
        if (Mach_val.length === 0 || CD_tot.length === 0) {
            console.warn('No data to plot');
            return;
        }
        
        const machMin = Math.min(...Mach_val);
        const machMax = Math.max(...Mach_val);
        const cdMin = Math.min(...CD_tot);
        const cdMax = Math.max(...CD_tot);
        
        // Add some padding to ranges
        const machRange = machMax - machMin;
        const cdRange = cdMax - cdMin;
        const machMinPlot = Math.max(0, machMin - machRange * 0.05);
        const machMaxPlot = machMax + machRange * 0.05;
        const cdMinPlot = Math.max(0, cdMin - cdRange * 0.1);
        const cdMaxPlot = cdMax + cdRange * 0.1;
        
        // Helper functions
        const toCanvasX = (x: number) => padding.left + ((x - machMinPlot) / (machMaxPlot - machMinPlot)) * chartWidth;
        const toCanvasY = (y: number) => padding.top + chartHeight - ((y - cdMinPlot) / (cdMaxPlot - cdMinPlot)) * chartHeight;
        
        // Draw grid
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1;
        
        // Vertical grid lines
        const machSteps = 10;
        for (let i = 0; i <= machSteps; i++) {
            const x = padding.left + (i / machSteps) * chartWidth;
            ctx.beginPath();
            ctx.moveTo(x, padding.top);
            ctx.lineTo(x, height - padding.bottom);
            ctx.stroke();
        }
        
        // Horizontal grid lines
        const cdSteps = 10;
        for (let i = 0; i <= cdSteps; i++) {
            const y = padding.top + (i / cdSteps) * chartHeight;
            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(width - padding.right, y);
            ctx.stroke();
        }
        
        // Draw axes
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(padding.left, padding.top);
        ctx.lineTo(padding.left, height - padding.bottom);
        ctx.lineTo(width - padding.right, height - padding.bottom);
        ctx.stroke();
        
        // Draw data line
        ctx.strokeStyle = '#ff4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        
        for (let i = 0; i < Mach_val.length; i++) {
            const x = toCanvasX(Mach_val[i]);
            const y = toCanvasY(CD_tot[i]);
            
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
        
        // Draw axis labels
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        
        // X axis labels
        for (let i = 0; i <= machSteps; i++) {
            const value = machMinPlot + (i / machSteps) * (machMaxPlot - machMinPlot);
            const x = padding.left + (i / machSteps) * chartWidth;
            ctx.fillText(value.toFixed(2), x, height - padding.bottom + 20);
        }
        
        // Y axis labels
        ctx.textAlign = 'right';
        for (let i = 0; i <= cdSteps; i++) {
            const value = cdMinPlot + ((cdSteps - i) / cdSteps) * (cdMaxPlot - cdMinPlot);
            const y = padding.top + (i / cdSteps) * chartHeight;
            ctx.fillText(value.toFixed(3), padding.left - 8, y + 4);
        }
        
        // Axis titles
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Mach Sayısı', width / 2, height - 10);
        
        ctx.save();
        ctx.translate(20, height / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('Sürükleme Katsayısı (CD)', 0, 0);
        ctx.restore();
        
        // Title
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`DATCOM Metodolojisi: Mach vs CD (${results.burun_tipi})`, width / 2, 20);
    }

    // ========================================
    // PDF REPORT METHODS
    // ========================================

    /** Design Report: çizimde seçilen burun şekli (PDF Type satırı için). */
    private getNoseConeShapeLabelForReport(shape: string): string {
        const key = `designStudio.noseShape.${shape}` as const;
        const tr = this.translate.instant(key);
        return tr !== key ? tr : shape;
    }

    /** Bileşen ağacı ile aynı gövde / geçiş görünen adı. */
    private getBodyComponentReportDisplayName(component: any): string {
        if (component.treeLabel?.trim()) {
            return component.treeLabel.trim();
        }
        if (component.type === 'bodyTube') {
            const bodyTubes = this.bodyComponents.filter(c => c.type === 'bodyTube');
            const idx = bodyTubes.findIndex(c => c.id === component.id);
            const num = idx >= 0 ? bodyTubes.length - idx : 1;
            return this.translate.instant('designStudio.bodyTubeNumbered', { n: num });
        }
        const transitions = this.bodyComponents.filter(c => c.type === 'transition');
        const idx = transitions.findIndex(c => c.id === component.id);
        const num = idx >= 0 ? transitions.length - idx : 1;
        return this.translate.instant('designStudio.transitionNumbered', { n: num });
    }

    /** Motor seçim kutusundaki görünen ad veya özel/motor etiketi. */
    private getEngineMotorTypeLabelForReport(): string {
        const sel = document.getElementById('engineSelect') as HTMLSelectElement | null;
        if (sel && sel.selectedIndex >= 0 && sel.value) {
            if (sel.value.startsWith('custom-')) {
                return this.translate.instant('designStudio.motorCustomDefinition');
            }
            const txt = sel.options[sel.selectedIndex]?.textContent?.trim();
            if (txt) {
                return txt;
            }
        }
        const eng: any = this.engine;
        if (eng?.manufacturer && eng?.designation) {
            return `${eng.manufacturer} ${eng.designation}`;
        }
        if (this.engine?.treeLabel?.trim()) {
            return this.engine.treeLabel.trim();
        }
        return this.translate.instant('designStudio.motorManualNone');
    }

    private getFinReportDisplayName(fin: Fins, index: number): string {
        if (fin.name?.trim()) {
            return fin.name.trim();
        }
        return this.finSetDefaultName(index + 1);
    }

    private getInternalComponentNameForPdf(component: any): string {
        if (component.treeLabel?.trim()) {
            return component.treeLabel.trim();
        }
        if (component.name && component.name.trim().length > 0) {
            return component.name.trim();
        }
        if (component.type) {
            return this.internalComponentDefaultLabel(component.type);
        }
        return this.translate.instant('designStudio.internal.unknown');
    }

    async generateDesignReport(): Promise<void> {
        const designBtn = document.getElementById('designReportBtn') as HTMLButtonElement;
        const originalContent = designBtn?.innerHTML || '';
        let loadingTimeout: ReturnType<typeof setTimeout> | null = null;
        
        // Set a timeout to show loading state if operation takes longer than 500ms
        loadingTimeout = setTimeout(() => {
            if (designBtn && !designBtn.disabled) {
                designBtn.disabled = true;
                designBtn.innerHTML =
                    '<i class="bi bi-file-earmark-pdf"></i> ' + this.translate.instant('designStudio.pdf.downloading');
            }
        }, 500);
        
        try {
            const jsPDF = await import('jspdf');
            const autoTable = await import('jspdf-autotable');

            const pdf = new jsPDF.default('p', 'mm', 'a4');
            let yPosition = 20;

            // Helper function to convert Turkish characters
            const convertTurkishChars = (text: string): string => {
                return text.replace(/[ğĞıİöÖüÜşŞçÇ]/g, (char) => {
                    const map: { [key: string]: string } = {
                        'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I',
                        'ö': 'o', 'Ö': 'O', 'ü': 'u', 'Ü': 'U',
                        'ş': 's', 'Ş': 'S', 'ç': 'c', 'Ç': 'C'
                    };
                    return map[char] || char;
                });
            };

            const pdfT = (key: string, params?: Record<string, string | number>) =>
                convertTurkishChars(this.translate.instant(key, params));

            // Helper function to draw background on current page
            const drawPageBackground = () => {
                const bgColor = [44, 44, 44]; // #2c2c2c in RGB
                pdf.setFillColor(bgColor[0], bgColor[1], bgColor[2]);
                pdf.rect(0, 0, 210, 297, 'F');
            };
            
            // Draw background on first page
            drawPageBackground();
            
            // Title
            pdf.setFontSize(20);
            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(255, 255, 255); // White text for dark background
            pdf.text(pdfT('designStudio.pdf.reportTitle'), 105, yPosition, { align: 'center' });
            yPosition += 10;

            // Decorative line
            pdf.setDrawColor(108, 122, 137);
            pdf.setLineWidth(1);
            pdf.line(30, yPosition, 180, yPosition);
            yPosition += 10;

            // Capture rocket canvas image - temporarily adjust view to center and scale, then restore
            const canvas = document.getElementById('rocketCanvas') as HTMLCanvasElement;
            if (canvas) {
                // Calculate rocket bounds to ensure full visibility
                const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
                    return total + component.length;
                }, 0);
                const totalRocketLength = this.noseCone.length + bodyComponentsLength + (this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0);
                
                const bodyComponentsMaxWidth = this.bodyComponents.reduce((max, component) => {
                    if (component.type === 'bodyTube') {
                        return Math.max(max, component.diameter);
                    } else if (component.type === 'transition') {
                        return Math.max(max, component.fromDiameter, component.toDiameter);
                    }
                    return max;
                }, 0);
                
                const maxWidth = Math.max(
                    this.noseCone.diameter, 
                    bodyComponentsMaxWidth,
                    this.noseCone.shoulderEnabled ? this.noseCone.shoulderDiameter : 0
                );
                
                // Calculate optimal scale to fit rocket with padding (mantıksal piksel boyutu)
                const padding = 50; // Padding around rocket
                const lw = this.rocketCanvasLogicalWidth;
                const lh = this.rocketCanvasLogicalHeight;
                const availableWidth = lw - (padding * 2);
                const availableHeight = lh - (padding * 2);
                const scaleX = availableWidth / totalRocketLength;
                const scaleY = availableHeight / maxWidth;
                const optimalScale = Math.min(scaleX, scaleY, 3); // Max scale of 3
                
                // Calculate rocket's actual pixel dimensions with optimal scale
                const noseConeLengthPx = this.noseCone.length * optimalScale;
                const bodyComponentsLengthPx = bodyComponentsLength * optimalScale;
                const shoulderLengthPx = (this.noseCone.shoulderEnabled ? this.noseCone.shoulderLength : 0) * optimalScale;
                const totalRocketLengthPx = noseConeLengthPx + bodyComponentsLengthPx + shoulderLengthPx;
                const rocketWidthPx = maxWidth * optimalScale;
                
                // Calculate rocket's bounding box
                // In drawRocket: 
                // - noseConeStartX = originX (nose cone starts here)
                // - rocketStartX = originX - bodyComponentsLengthPx (body components start here)
                // - Body components span from (originX - bodyComponentsLengthPx) to originX
                // - Nose cone spans from originX to (originX + noseConeLengthPx)
                // So rocket's absolute start: originX - bodyComponentsLengthPx
                // Rocket's absolute end: originX + noseConeLengthPx
                // Rocket's total length: bodyComponentsLengthPx + noseConeLengthPx
                // Rocket's center (absolute): (rocketStart + rocketEnd) / 2 = originX + (noseConeLengthPx - bodyComponentsLengthPx) / 2
                
                // Calculate rocket center offset relative to origin
                // When originX = 0, rocket starts at -bodyComponentsLengthPx and ends at noseConeLengthPx
                // Rocket center relative to origin: (-bodyComponentsLengthPx + noseConeLengthPx) / 2
                // This gives us the offset from origin to rocket's center
                const rocketStartRelativeToOrigin = -bodyComponentsLengthPx;
                const rocketEndRelativeToOrigin = noseConeLengthPx;
                const rocketCenterRelativeToOrigin = (rocketStartRelativeToOrigin + rocketEndRelativeToOrigin) / 2;
                
                // Save current canvas state
                const originalScale = this.scale;
                const originalOriginX = this.originX;
                const originalOriginY = this.originY;
                
                // Temporarily adjust scale and origin to center and fit rocket
                // Set origin so that rocket's center is at canvas center
                this.scale = optimalScale;
                // Center rocket horizontally: canvas center - rocket center offset from origin
                this.originX = (lw / 2) - rocketCenterRelativeToOrigin;
                this.originY = lh / 2;
                
                const originalCtx = this.ctx;
                
                // Geçici canvas: mantıksal boyut + DPR (PDF görüntüsü keskin kalsın)
                const pdfDpr = Math.min(window.devicePixelRatio || 1, 2);
                const tempCanvas = document.createElement('canvas');
                tempCanvas.width = Math.round(lw * pdfDpr);
                tempCanvas.height = Math.round(lh * pdfDpr);
                const tempCtx = tempCanvas.getContext('2d')!;
                tempCtx.setTransform(pdfDpr, 0, 0, pdfDpr, 0, 0);
                tempCtx.imageSmoothingEnabled = true;
                (tempCtx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high';
                
                // Temporarily replace context and canvas reference
                const originalCanvasRef = this.canvas;
                this.canvas = tempCanvas;
                this.ctx = tempCtx;
                
                // Draw everything (grid, rulers, rocket, fins, etc.) on temporary canvas
                try {
                    this.ensureDefaultColors();
                    tempCtx.clearRect(0, 0, lw, lh);
                    tempCtx.fillStyle = '#f4f6f9';
                    tempCtx.fillRect(0, 0, lw, lh);
                    
                    this.drawGrid();
                    this.drawRulers();
                    this.drawFins('back');
                    this.drawRocket();
                    this.drawFins('front');
                    this.drawCGandCP();
                } catch (error) {
                    console.error('Error drawing rocket for PDF:', error);
                }
                
                // Restore original canvas reference
                this.canvas = originalCanvasRef;
                
                // Restore original canvas state immediately
                this.scale = originalScale;
                this.originX = originalOriginX;
                this.originY = originalOriginY;
                this.ctx = originalCtx;
                
                // Redraw original canvas to restore user's view (this happens so fast user won't notice)
                this.draw();
                
                // Get image data from temporary canvas
                const canvasDataUrl = tempCanvas.toDataURL('image/png');
                
                const imgWidth = 150;
                const imgHeight = (lh * imgWidth) / lw;
                
                if (yPosition + imgHeight > 250) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }

                // Center the image horizontally
                const pageWidth = 210;
                const imgX = (pageWidth - imgWidth) / 2;
                pdf.addImage(canvasDataUrl, 'PNG', imgX, yPosition, imgWidth, imgHeight);
                yPosition += imgHeight + 10;
            }

            // Total Rocket Properties section - Table format
            const unitInfo = this.getUnitSystemInfo();
            const totalWeight = document.getElementById('totalWeight')?.textContent || '0 g';
            const overallDrag = document.getElementById('overallDrag')?.textContent || '1.0';
            const maxVelocity = document.getElementById('maxVelocity')?.textContent || '0 m/s';
            const maxAltitude = document.getElementById('maxAltitude')?.textContent || '0 m';

            pdf.setFontSize(12);
            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(255, 255, 255); // White text for dark background
            pdf.text(pdfT('designStudio.pdf.totalProperties'), 105, yPosition, { align: 'center' });
            yPosition += 10;

            autoTable.default(pdf, {
                startY: yPosition,
                head: [[pdfT('designStudio.pdf.parameter'), pdfT('designStudio.pdf.value')]],
                body: [
                    [pdfT('designStudio.pdf.totalWeight'), convertTurkishChars(totalWeight)],
                    [pdfT('designStudio.pdf.overallCd'), convertTurkishChars(overallDrag)],
                    [pdfT('designStudio.pdf.maxVelocity'), convertTurkishChars(maxVelocity)],
                    [pdfT('designStudio.pdf.maxAltitude'), convertTurkishChars(maxAltitude)]
                ],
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
                columnStyles: {
                    0: { halign: 'center', cellWidth: 85 },
                    1: { halign: 'center', cellWidth: 85 }
                },
                margin: { left: 20, right: 20 },
                tableWidth: 170,
                pageBreak: 'auto',
                rowPageBreak: 'avoid'
            });

            yPosition = (pdf as any).lastAutoTable.finalY + 15;

            // Nose Cone Parameters - Table format
            if (yPosition > 200) {
                pdf.addPage();
                drawPageBackground();
                yPosition = 20;
            }

            pdf.setFontSize(12);
            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(255, 255, 255); // White text for dark background
            pdf.text(pdfT('designStudio.pdf.noseParams'), 105, yPosition, { align: 'center' });
            yPosition += 10;

            const noseLength = this.convertLengthFromMKS(this.noseCone.length / 100);
            const noseDiameter = this.convertLengthFromMKS(this.noseCone.diameter / 100);
            const noseThickness = this.convertLengthFromMKS(this.noseCone.wallThickness / 100);

            autoTable.default(pdf, {
                startY: yPosition,
                head: [[pdfT('designStudio.pdf.parameter'), pdfT('designStudio.pdf.value')]],
                body: [
                    [pdfT('designStudio.pdf.label'), convertTurkishChars(this.noseCone.treeLabel?.trim() || this.translate.instant('designStudio.noseConeDefault'))],
                    [pdfT('designStudio.pdf.type'), convertTurkishChars(this.getNoseConeShapeLabelForReport(this.noseCone.shape))],
                    [pdfT('designStudio.pdf.length'), `${noseLength.toFixed(2)} ${unitInfo.lengthSymbol}`],
                    [pdfT('designStudio.pdf.diameter'), `${noseDiameter.toFixed(2)} ${unitInfo.lengthSymbol}`],
                    [pdfT('designStudio.pdf.wallThickness'), `${noseThickness.toFixed(3)} ${unitInfo.lengthSymbol}`],
                    [pdfT('designStudio.pdf.material'), convertTurkishChars(this.noseCone.material)],
                    [pdfT('designStudio.pdf.finish'), convertTurkishChars(this.noseCone.finish)]
                ],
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
                columnStyles: {
                    0: { halign: 'center', cellWidth: 85 },
                    1: { halign: 'center', cellWidth: 85 }
                },
                margin: { left: 20, right: 20 },
                tableWidth: 170,
                pageBreak: 'auto',
                rowPageBreak: 'avoid'
            });

            yPosition = (pdf as any).lastAutoTable.finalY + 10;
            
            // Add notes table for Nose Cone if available
            if (this.noseCone.notes && this.noseCone.notes.trim().length > 0) {
                if (yPosition > 250) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }
                
                autoTable.default(pdf, {
                    startY: yPosition,
                    head: [[pdfT('designStudio.pdf.noseNotes')]],
                    body: [[convertTurkishChars(this.noseCone.notes)]],
                    theme: 'grid',
                    headStyles: {
                        fillColor: [108, 122, 137],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        halign: 'center'
                    },
                    bodyStyles: {
                        fontSize: 8,
                        cellPadding: 3,
                        halign: 'left',
                        valign: 'top',
                        fillColor: [60, 60, 60], // Dark gray background for dark theme
                        textColor: [255, 255, 255] // White text for dark background
                    },
                    columnStyles: {
                        0: { cellWidth: 170 }
                    },
                    margin: { left: 20, right: 20 },
                    tableWidth: 170,
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid'
                });
                
                yPosition = (pdf as any).lastAutoTable.finalY + 15;
            } else {
                yPosition += 5;
            }

            // Body Components - Table format
            if (this.bodyComponents.length > 0) {
                if (yPosition > 200) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }

                pdf.setFontSize(12);
                pdf.setFont('helvetica', 'bold');
                pdf.setTextColor(255, 255, 255); // White text for dark background
                pdf.text(pdfT('designStudio.pdf.bodyComponents'), 105, yPosition, { align: 'center' });
                yPosition += 10;

                const bodyTableData = this.bodyComponents.map((component) => {
                    const compLength = this.convertLengthFromMKS(component.length / 100);
                    const compDiameter = this.convertLengthFromMKS(component.diameter / 100);
                    const compThickness = this.convertLengthFromMKS(component.wallThickness / 100);
                    return [
                        convertTurkishChars(this.getBodyComponentReportDisplayName(component)),
                        `${compLength.toFixed(2)} ${unitInfo.lengthSymbol}`,
                        `${compDiameter.toFixed(2)} ${unitInfo.lengthSymbol}`,
                        `${compThickness.toFixed(3)} ${unitInfo.lengthSymbol}`,
                        convertTurkishChars(component.material),
                        convertTurkishChars(component.finish)
                    ];
                });

                const pageWidth = 210;
                const maxTableWidth = pageWidth - 40;
                const totalColumns = 6;
                const columnWidth = maxTableWidth / totalColumns;
                
                autoTable.default(pdf, {
                    startY: yPosition,
                    head: [[pdfT('designStudio.pdf.component'), pdfT('designStudio.pdf.bodyLength'), pdfT('designStudio.pdf.bodyDiameter'), pdfT('designStudio.pdf.wallThicknessShort'), pdfT('designStudio.pdf.material'), pdfT('designStudio.pdf.surface')]],
                    body: bodyTableData,
                    theme: 'grid',
                    headStyles: {
                        fillColor: [108, 122, 137],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        halign: 'center',
                        fontSize: 7
                    },
                    bodyStyles: {
                        fontSize: 7,
                        cellPadding: 1.5,
                        halign: 'center',
                        fillColor: [60, 60, 60], // Dark gray background for dark theme
                        textColor: [255, 255, 255] // White text for dark background
                    },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: columnWidth },
                        1: { halign: 'center', cellWidth: columnWidth },
                        2: { halign: 'center', cellWidth: columnWidth },
                        3: { halign: 'center', cellWidth: columnWidth },
                        4: { halign: 'center', cellWidth: columnWidth },
                        5: { halign: 'center', cellWidth: columnWidth }
                    },
                    margin: { left: 20, right: 20 },
                    tableWidth: maxTableWidth,
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid'
                });

                yPosition = (pdf as any).lastAutoTable.finalY + 10;
                
                // Add notes tables for Body Components if any have notes
                this.bodyComponents.forEach((component) => {
                    if (component.notes && component.notes.trim().length > 0) {
                        if (yPosition > 250) {
                            pdf.addPage();
                            drawPageBackground();
                            yPosition = 20;
                        }
                        
                        const componentLabel = pdfT('designStudio.pdf.notesTitle', {
                            name: this.getBodyComponentReportDisplayName(component)
                        });
                        
                        autoTable.default(pdf, {
                            startY: yPosition,
                            head: [[componentLabel]],
                            body: [[convertTurkishChars(component.notes)]],
                            theme: 'grid',
                            headStyles: {
                                fillColor: [108, 122, 137],
                                textColor: [255, 255, 255],
                                fontStyle: 'bold',
                                halign: 'center'
                            },
                            bodyStyles: {
                                fontSize: 8,
                                cellPadding: 3,
                                halign: 'left',
                                valign: 'top',
                                fillColor: [60, 60, 60], // Dark gray background for dark theme
                                textColor: [255, 255, 255] // White text for dark background
                            },
                            columnStyles: {
                                0: { cellWidth: maxTableWidth }
                            },
                            margin: { left: 20, right: 20 },
                            tableWidth: maxTableWidth,
                            pageBreak: 'auto',
                            rowPageBreak: 'avoid'
                        });
                        
                        yPosition = (pdf as any).lastAutoTable.finalY + 10;
                    }
                });
                
                yPosition += 5;
            }

            // Fins - Table format
            if (this.finsList.length > 0) {
                if (yPosition > 200) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }

                pdf.setFontSize(12);
                pdf.setFont('helvetica', 'bold');
                pdf.setTextColor(255, 255, 255); // White text for dark background
                pdf.text(pdfT('designStudio.pdf.fins'), 105, yPosition, { align: 'center' });
                yPosition += 10;

                const finsTableData = this.finsList.map((fin, index) => {
                    const rootChord = this.convertLengthFromMKS(fin.rootChord / 100);
                    const tipChord = this.convertLengthFromMKS(fin.tipChord / 100);
                    const height = this.convertLengthFromMKS(fin.height / 100);
                    const thickness = this.convertLengthFromMKS(fin.thickness / 10 / 100);
                    return [
                        convertTurkishChars(this.getFinReportDisplayName(fin, index)),
                        convertTurkishChars(fin.type),
                        fin.count.toString(),
                        `${rootChord.toFixed(2)} ${unitInfo.lengthSymbol}`,
                        `${tipChord.toFixed(2)} ${unitInfo.lengthSymbol}`,
                        `${height.toFixed(2)} ${unitInfo.lengthSymbol}`,
                        `${thickness.toFixed(3)} ${unitInfo.lengthSymbol}`,
                        convertTurkishChars(fin.material)
                    ];
                });

                const pageWidth = 210;
                const maxTableWidth = pageWidth - 40;
                const totalColumns = 8;
                const columnWidth = maxTableWidth / totalColumns;
                
                autoTable.default(pdf, {
                    startY: yPosition,
                    head: [[pdfT('designStudio.pdf.finSet'), pdfT('designStudio.pdf.finType'), pdfT('designStudio.pdf.count'), pdfT('designStudio.pdf.rootChord'), pdfT('designStudio.pdf.tipChord'), pdfT('designStudio.pdf.finHeight'), pdfT('designStudio.pdf.thickness'), pdfT('designStudio.pdf.material')]],
                    body: finsTableData,
                    theme: 'grid',
                    headStyles: {
                        fillColor: [108, 122, 137],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        halign: 'center',
                        fontSize: 7
                    },
                    bodyStyles: {
                        fontSize: 7,
                        cellPadding: 1.5,
                        halign: 'center',
                        fillColor: [60, 60, 60], // Dark gray background for dark theme
                        textColor: [255, 255, 255] // White text for dark background
                    },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: columnWidth },
                        1: { halign: 'center', cellWidth: columnWidth },
                        2: { halign: 'center', cellWidth: columnWidth },
                        3: { halign: 'center', cellWidth: columnWidth },
                        4: { halign: 'center', cellWidth: columnWidth },
                        5: { halign: 'center', cellWidth: columnWidth },
                        6: { halign: 'center', cellWidth: columnWidth },
                        7: { halign: 'center', cellWidth: columnWidth }
                    },
                    margin: { left: 20, right: 20 },
                    tableWidth: maxTableWidth,
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid'
                });

                yPosition = (pdf as any).lastAutoTable.finalY + 10;
                
                // Add notes tables for Fins if any have notes
                this.finsList.forEach((fin, index) => {
                    if (fin.notes && fin.notes.trim().length > 0) {
                        if (yPosition > 250) {
                            pdf.addPage();
                            drawPageBackground();
                            yPosition = 20;
                        }
                        
                        autoTable.default(pdf, {
                            startY: yPosition,
                            head: [[pdfT('designStudio.pdf.notesTitle', { name: this.getFinReportDisplayName(fin, index) })]],
                            body: [[convertTurkishChars(fin.notes)]],
                            theme: 'grid',
                            headStyles: {
                                fillColor: [108, 122, 137],
                                textColor: [255, 255, 255],
                                fontStyle: 'bold',
                                halign: 'center'
                            },
                            bodyStyles: {
                                fontSize: 8,
                                cellPadding: 3,
                                halign: 'left',
                                valign: 'top',
                                fillColor: [60, 60, 60], // Dark gray background for dark theme
                                textColor: [255, 255, 255] // White text for dark background
                            },
                            columnStyles: {
                                0: { cellWidth: maxTableWidth }
                            },
                            margin: { left: 20, right: 20 },
                            tableWidth: maxTableWidth,
                            pageBreak: 'auto',
                            rowPageBreak: 'avoid'
                        });
                        
                        yPosition = (pdf as any).lastAutoTable.finalY + 10;
                    }
                });
                
                yPosition += 5;
            }

            // Engine Parameters - Table format
            if (yPosition > 200) {
                pdf.addPage();
                drawPageBackground();
                yPosition = 20;
            }

            pdf.setFontSize(12);
            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(255, 255, 255); // White text for dark background
            pdf.text(pdfT('designStudio.pdf.engineParams'), 105, yPosition, { align: 'center' });
            yPosition += 10;

            const engineWeight = this.convertMassFromMKS(this.engine.totalWeight / 1000);
            const propellantWeight = this.convertMassFromMKS(this.engine.propellantWeight / 1000);

            autoTable.default(pdf, {
                startY: yPosition,
                head: [[pdfT('designStudio.pdf.parameter'), pdfT('designStudio.pdf.value')]],
                body: [
                    [pdfT('designStudio.pdf.label'), convertTurkishChars(this.engine.treeLabel?.trim() || this.translate.instant('designStudio.engineDefault'))],
                    [pdfT('designStudio.pdf.type'), convertTurkishChars(this.getEngineMotorTypeLabelForReport())],
                    [pdfT('designStudio.pdf.totalWeightEngine'), `${engineWeight.toFixed(2)} ${unitInfo.massSymbol}`],
                    [pdfT('designStudio.pdf.propellantWeight'), `${propellantWeight.toFixed(2)} ${unitInfo.massSymbol}`],
                    [pdfT('designStudio.pdf.thrust'), `${this.engine.thrust.toFixed(1)} N`],
                    [pdfT('designStudio.pdf.burnTime'), `${this.engine.burnTime.toFixed(2)} s`],
                    [pdfT('designStudio.pdf.delay'), `${this.engine.delay.toFixed(2)} s`]
                ],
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
                columnStyles: {
                    0: { halign: 'center', cellWidth: 85 },
                    1: { halign: 'center', cellWidth: 85 }
                },
                margin: { left: 20, right: 20 },
                tableWidth: 170,
                pageBreak: 'auto',
                rowPageBreak: 'avoid'
            });

            yPosition = (pdf as any).lastAutoTable.finalY + 10;
            
            // Add notes table for Engine if available
            if (this.engine.notes && this.engine.notes.trim().length > 0) {
                if (yPosition > 250) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }
                
                autoTable.default(pdf, {
                    startY: yPosition,
                    head: [[pdfT('designStudio.pdf.engineNotes')]],
                    body: [[convertTurkishChars(this.engine.notes)]],
                    theme: 'grid',
                    headStyles: {
                        fillColor: [108, 122, 137],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        halign: 'center'
                    },
                    bodyStyles: {
                        fontSize: 8,
                        cellPadding: 3,
                        halign: 'left',
                        valign: 'top',
                        fillColor: [60, 60, 60], // Dark gray background for dark theme
                        textColor: [255, 255, 255] // White text for dark background
                    },
                    columnStyles: {
                        0: { cellWidth: 170 }
                    },
                    margin: { left: 20, right: 20 },
                    tableWidth: 170,
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid'
                });
                
                yPosition = (pdf as any).lastAutoTable.finalY + 15;
            } else {
                yPosition += 5;
            }

            // Internal Components - Table format
            if (this.internalComponents.length > 0) {
                if (yPosition > 200) {
                    pdf.addPage();
                    drawPageBackground();
                    yPosition = 20;
                }

                pdf.setFontSize(12);
                pdf.setFont('helvetica', 'bold');
                pdf.setTextColor(255, 255, 255); // White text for dark background
                pdf.text(pdfT('designStudio.pdf.internalComponents'), 105, yPosition, { align: 'center' });
                yPosition += 10;

                const internalTableData = this.internalComponents.map((component) => {
                    const componentName = this.getInternalComponentNameForPdf(component);
                    const row: string[] = [
                        convertTurkishChars(componentName)
                    ];
                    
                    if (component.length) {
                        const compLength = this.convertLengthFromMKS(component.length / 100);
                        row.push(`${compLength.toFixed(2)} ${unitInfo.lengthSymbol}`);
                    } else {
                        row.push('--');
                    }
                    
                    if (component.diameter) {
                        const compDiameter = this.convertLengthFromMKS(component.diameter / 100);
                        row.push(`${compDiameter.toFixed(2)} ${unitInfo.lengthSymbol}`);
                    } else {
                        row.push('--');
                    }
                    
                    // Calculate component weight using the same logic as getAllPartsWeights
                    let componentWeight = 0;
                    let componentVolume = 0;
                    
                    switch (component.type) {
                        case 'innerTube':
                            componentVolume = this.calculateInnerTubeVolume(component);
                            const innerTubeMaterialProps = this.getMaterialProperties(component.material);
                            componentWeight = componentVolume * innerTubeMaterialProps.density;
                            break;
                        case 'bulkhead':
                            componentVolume = this.calculateBulkheadVolume(component);
                            const bulkheadMaterialProps = this.getMaterialProperties(component.material);
                            componentWeight = componentVolume * bulkheadMaterialProps.density;
                            break;
                        case 'engineBlock':
                            componentVolume = this.calculateEngineBlockVolume(component);
                            const engineBlockMaterialProps = this.getMaterialProperties(component.material);
                            componentWeight = componentVolume * engineBlockMaterialProps.density;
                            break;
                        case 'parachute':
                            componentWeight = this.getParachuteTotalMassGrams(component);
                            break;
                        case 'shockCord':
                            const shockCordLength = component.length || 0; // cm
                            const shockCordDiameter = 0.3; // cm (3mm tipik şok kordonu çapı)
                            const shockCordRadius = shockCordDiameter / 2;
                            componentVolume = Math.PI * shockCordRadius * shockCordRadius * shockCordLength;
                            const shockCordDensity = 1.15; // g/cm³ (Nylon yoğunluğu)
                            componentWeight = componentVolume * shockCordDensity;
                            break;
                        case 'massComponent':
                            componentWeight = component.mass || 0;
                            break;
                        case 'avionicsPart':
                            const avionicsWidthSim = component.width || 0; // cm
                            const avionicsHeightSim = component.height || 0; // cm
                            const avionicsThickness = 0.2; // cm (2mm varsayılan PCB kalınlığı)
                            
                            // Şekle göre alan hesaplama
                            let avionicsArea = 0;
                            if (component.shape === 'rectangle' || component.shape === 'square') {
                                avionicsArea = avionicsWidthSim * avionicsHeightSim;
                            } else if (component.shape === 'circle') {
                                const radius = Math.min(avionicsWidthSim, avionicsHeightSim) / 2;
                                avionicsArea = Math.PI * radius * radius;
                            } else if (component.shape === 'triangle') {
                                avionicsArea = (avionicsWidthSim * avionicsHeightSim) / 2;
                            } else if (component.shape === 'pentagon') {
                                const side = Math.min(avionicsWidthSim, avionicsHeightSim);
                                avionicsArea = 0.25 * Math.sqrt(5 * (5 + 2 * Math.sqrt(5))) * side * side;
                            } else if (component.shape === 'hexagon') {
                                const side = Math.min(avionicsWidthSim, avionicsHeightSim);
                                avionicsArea = (3 * Math.sqrt(3) / 2) * side * side;
                            } else {
                                avionicsArea = avionicsWidthSim * avionicsHeightSim;
                            }
                            
                            componentVolume = avionicsArea * avionicsThickness;
                            const avionicsDensity = 1.5; // g/cm³
                            componentWeight = componentVolume * avionicsDensity;
                            break;
                    }
                    
                    if (componentWeight > 0) {
                        const compWeight = this.convertMassFromMKS(componentWeight / 1000);
                        row.push(`${compWeight.toFixed(2)} ${unitInfo.massSymbol}`);
                    } else {
                        row.push('--');
                    }
                    
                    return row;
                });

                const pageWidth = 210;
                const maxTableWidth = pageWidth - 40;
                const totalColumns = 4;
                const columnWidth = maxTableWidth / totalColumns;
                
                autoTable.default(pdf, {
                    startY: yPosition,
                    head: [[pdfT('designStudio.pdf.component'), pdfT('designStudio.pdf.length'), pdfT('designStudio.pdf.diameter'), pdfT('designStudio.pdf.weight')]],
                    body: internalTableData,
                    theme: 'grid',
                    headStyles: {
                        fillColor: [108, 122, 137],
                        textColor: [255, 255, 255],
                        fontStyle: 'bold',
                        halign: 'center',
                        fontSize: 7
                    },
                    bodyStyles: {
                        fontSize: 7,
                        cellPadding: 1.5,
                        halign: 'center',
                        fillColor: [60, 60, 60], // Dark gray background for dark theme
                        textColor: [255, 255, 255] // White text for dark background
                    },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: columnWidth },
                        1: { halign: 'center', cellWidth: columnWidth },
                        2: { halign: 'center', cellWidth: columnWidth },
                        3: { halign: 'center', cellWidth: columnWidth }
                    },
                    margin: { left: 20, right: 20 },
                    tableWidth: maxTableWidth,
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid'
                });

                yPosition = (pdf as any).lastAutoTable.finalY + 10;
                
                // Add notes tables for Internal Components if any have notes
                this.internalComponents.forEach((component) => {
                    if (component.notes && component.notes.trim().length > 0) {
                        if (yPosition > 250) {
                            pdf.addPage();
                            drawPageBackground();
                            yPosition = 20;
                        }
                        
                        const componentName = this.getInternalComponentNameForPdf(component);
                        
                        autoTable.default(pdf, {
                            startY: yPosition,
                            head: [[pdfT('designStudio.pdf.notesTitle', { name: componentName })]],
                            body: [[convertTurkishChars(component.notes)]],
                            theme: 'grid',
                            headStyles: {
                                fillColor: [108, 122, 137],
                                textColor: [255, 255, 255],
                                fontStyle: 'bold',
                                halign: 'center'
                            },
                            bodyStyles: {
                                fontSize: 8,
                                cellPadding: 3,
                                halign: 'left',
                                valign: 'top',
                                fillColor: [60, 60, 60], // Dark gray background for dark theme
                                textColor: [255, 255, 255] // White text for dark background
                            },
                            columnStyles: {
                                0: { cellWidth: maxTableWidth }
                            },
                            margin: { left: 20, right: 20 },
                            tableWidth: maxTableWidth,
                            pageBreak: 'auto',
                            rowPageBreak: 'avoid'
                        });
                        
                        yPosition = (pdf as any).lastAutoTable.finalY + 10;
                    }
                });
                
                yPosition += 5;
            }

            // Add footer to all pages (background already drawn on each page)
            const totalPages = pdf.getNumberOfPages();
            for (let i = 1; i <= totalPages; i++) {
                pdf.setPage(i);
                
                pdf.setFontSize(8);
                pdf.setFont('helvetica', 'normal');
                pdf.setTextColor(255, 255, 255); // White text for dark background
                pdf.text(pdfT('designStudio.pdf.pageOf', { current: i, total: totalPages }), 20, 290, { align: 'left' });
                
                pdf.setDrawColor(108, 122, 137);
                pdf.setLineWidth(0.5);
                pdf.line(20, 285, 190, 285);
            }

            pdf.save('rocket-design-report.pdf');
        } catch (error) {
            console.error('Error generating Design Report:', error);
        } finally {
            // Clear timeout if it hasn't fired yet
            if (loadingTimeout) {
                clearTimeout(loadingTimeout);
            }
            
            // Restore button state if it was changed
            if (designBtn && designBtn.disabled) {
                designBtn.disabled = false;
                designBtn.innerHTML = originalContent;
            }
        }
    }

    async generateAnalysisReport(): Promise<void> {
        const analysisBtn = document.getElementById('analysisReportBtn') as HTMLButtonElement;
        const originalContent = analysisBtn?.innerHTML || '';
        
        // Update button to show loading state
        if (analysisBtn) {
            analysisBtn.disabled = true;
            analysisBtn.innerHTML =
                '<i class="bi bi-file-earmark-pdf"></i> ' + this.translate.instant('designStudio.pdf.downloading');
        }
        
        try {
            // Get Weight Summary data
            const weightParts = this.getAllPartsWeights();
            const totalWeightG = weightParts.reduce((sum, part) => sum + part.weight, 0);
            const unitInfo = this.getUnitSystemInfo();
            const totalWeightInKg = totalWeightG / 1000;
            const convertedTotalWeight = this.convertMassFromMKS(totalWeightInKg);

            // Get CD Analysis data
            const cdParams = this.getCdAnalysisParams();
            const cdResults = this.calculateCdAnalysis(cdParams);

            // Prepare weight summary table
            const weightTableData = weightParts.map(part => {
                const weightInKg = part.weight / 1000;
                const convertedWeight = this.convertMassFromMKS(weightInKg);
                return {
                    name: part.name || 'Unnamed Component',
                    weight: `${convertedWeight.toFixed(2)} ${unitInfo.massSymbol}`
                };
            });
            
            // Add total weight row to the table
            weightTableData.push({
                name: this.translate.instant('designStudio.pdf.totalWeightRow'),
                weight: `${convertedTotalWeight.toFixed(2)} ${unitInfo.massSymbol}`
            });

            // Prepare CD analysis table
            const cdTableData = [
                {
                    parameter: this.translate.instant('designStudio.pdf.cdNoseType'),
                    value: cdResults.burun_tipi
                },
                {
                    parameter: this.translate.instant('designStudio.pdf.cdAvgSubsonic'),
                    value: cdResults.cdSubsonic.toFixed(4)
                },
                {
                    parameter: this.translate.instant('designStudio.pdf.cdMaxTransonic'),
                    value: cdResults.cdTransonic > 0 ? cdResults.cdTransonic.toFixed(4) : '--'
                }
            ];

            // Trajectory RK4 (same as Trajectory Analysis modal) for PDF charts
            this.runTrajectoryRk4(totalWeightG);
            const trajRes = this.trajectoryResult;
            const trajectoryCharts: PdfReportConfig['charts'] = [];
            if (trajRes && trajRes.t.length > 1) {
                const maxPts = 420;
                const ds = this.downsampleTrajectoryChartSeries(trajRes.t, trajRes.y, trajRes.Vx, trajRes.Vy, maxPts);
                if (ds.t.length > 0) {
                    const altDisp = ds.yMks.map(h => this.convertLengthFromMKS(h));
                    const velDisp = ds.vMks.map(v =>
                        this.unitSystemService.convertVelocityFromMKS(v, this.getCurrentUnitSystem())
                    );
                    const xLabel = this.translate.instant('designStudio.trajectoryModal.axisTime');
                    const yAltLabel = `${this.translate.instant('designStudio.trajectoryModal.axisAltitude')} (${unitInfo.lengthSymbol})`;
                    const yVelLabel = `${this.translate.instant('designStudio.trajectoryModal.axisVelocity')} (${unitInfo.velocitySymbol})`;
                    const lineColor = this.readCssColorVar('--primary-color', '#3b82f6');
                    const altPoints = ds.t.map((ti, i) => ({ x: ti, y: altDisp[i] }));
                    const velPoints = ds.t.map((ti, i) => ({ x: ti, y: velDisp[i] }));
                    trajectoryCharts.push({
                        title: this.translate.instant('designStudio.trajectoryModal.chartAltitudeTime'),
                        color: lineColor,
                        xAxisLabel: xLabel,
                        yAxisLabel: yAltLabel,
                        data: {
                            datasets: [
                                {
                                    type: 'line' as const,
                                    label: yAltLabel,
                                    data: altPoints as any,
                                    borderColor: lineColor,
                                    backgroundColor: 'transparent',
                                    fill: false
                                }
                            ]
                        }
                    });
                    trajectoryCharts.push({
                        title: this.translate.instant('designStudio.trajectoryModal.chartVelocityTime'),
                        color: lineColor,
                        xAxisLabel: xLabel,
                        yAxisLabel: yVelLabel,
                        data: {
                            datasets: [
                                {
                                    type: 'line' as const,
                                    label: yVelLabel,
                                    data: velPoints as any,
                                    borderColor: lineColor,
                                    backgroundColor: 'transparent',
                                    fill: false
                                }
                            ]
                        }
                    });
                }
            }

            const lc = this.launchConditions;
            const launchConditionsTableData = [
                {
                    parameter: this.translate.instant('designStudio.labels.launchAltitude'),
                    value: this.formatLength(lc.altitudeGround)
                },
                {
                    parameter: this.translate.instant('designStudio.labels.latitudeDeg'),
                    value: `${lc.latitudeDeg.toFixed(2)}°`
                },
                {
                    parameter: this.translate.instant('designStudio.labels.avgWindSpeed'),
                    value: this.formatVelocity(lc.windSpeedAvg, 2)
                },
                {
                    parameter: this.translate.instant('designStudio.labels.windStdDev'),
                    value: this.formatVelocity(lc.windSigma, 2)
                },
                {
                    parameter: this.translate.instant('designStudio.labels.turbIntensityPct'),
                    value: `${lc.turbIntensityPct}%`
                },
                {
                    parameter: this.translate.instant('designStudio.labels.windDirectionMeteorological'),
                    value: `${lc.windDirDeg.toFixed(0)}°`
                },
                {
                    parameter: this.translate.instant('designStudio.labels.railLength'),
                    value: this.formatLength(lc.railLengthCm / 100)
                },
                {
                    parameter: this.translate.instant('designStudio.labels.railAngleFromVertical'),
                    value: `${lc.railAngleDeg.toFixed(1)}°`
                }
            ];

            // Create PDF config
            const pdfConfig: PdfReportConfig = {
                title: this.translate.instant('designStudio.pdf.analysisTitle'),
                statsTitle: '',
                chartsTitle: this.translate.instant('designStudio.pdf.trajectoryChartsTitle'),
                stats: [],
                charts: trajectoryCharts,
                tables: [
                    {
                        title: this.translate.instant('designStudio.pdf.launchConditionsTableTitle'),
                        columns: [
                            { header: this.translate.instant('designStudio.pdf.parameter'), dataKey: 'parameter' },
                            { header: this.translate.instant('designStudio.pdf.value'), dataKey: 'value' }
                        ],
                        data: launchConditionsTableData
                    },
                    {
                        title: this.translate.instant('designStudio.pdf.weightTableTitle'),
                        columns: [
                            { header: this.translate.instant('designStudio.pdf.partNameCol'), dataKey: 'name' },
                            { header: this.translate.instant('designStudio.pdf.weightCol'), dataKey: 'weight' }
                        ],
                        data: weightTableData
                    },
                    {
                        title: this.translate.instant('designStudio.pdf.cdTableTitle'),
                        columns: [
                            { header: this.translate.instant('designStudio.pdf.parameter'), dataKey: 'parameter' },
                            { header: this.translate.instant('designStudio.pdf.value'), dataKey: 'value' }
                        ],
                        data: cdTableData
                    }
                ],
                axisLabels: {
                    value: this.translate.instant('designStudio.pdf.axisValue'),
                    time: this.translate.instant('designStudio.pdf.axisTime')
                },
                fileName: 'rocket-analysis-report.pdf',
                layout: {
                    showStats: true,
                    showCharts: true,
                    showTables: true,
                    chartsPerRow: 2,
                    statsPerRow: 3
                }
            };

            await this.pdfReportService.generatePdfReport(pdfConfig);
        } catch (error) {
            console.error('Error generating Analysis Report:', error);
        } finally {
            // Restore button state
            if (analysisBtn) {
                analysisBtn.disabled = false;
                analysisBtn.innerHTML = originalContent;
            }
        }
    }

    // ========================================
    // STABILITY ANALYSIS METHODS
    // ========================================

    openStabilityAnalysisModal(): void {
        const modal = document.getElementById('stabilityAnalysisModal');
        if (modal) {
            this.openFinOverlay(modal);
            this.setupStabilityAnalysisModalEvents();
            
            // Auto-calculate on open
            this.runStabilityAnalysis();
        }
    }

    private setupStabilityAnalysisModalEvents(): void {
        const closeBtn = document.getElementById('closeStabilityAnalysisModalBtn');
        const modal = document.getElementById('stabilityAnalysisModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('stabilityAnalysisModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('stabilityAnalysisModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    private runStabilityAnalysis(): void {
        try {
            this.updateStabilityAnalysisCgCpDisplay();
        } catch (error) {
            console.error('Stability Analysis display error:', error);
            const resultsContainer = document.getElementById('stabilityAnalysisResults');
            if (resultsContainer) {
                resultsContainer.innerHTML =
                    '<p style="text-align: center; color: var(--text-secondary); padding: 2rem;">CP / CG gösterilemedi.</p>';
            }
        }
    }

    /** Çizimdeki CP ve CG ile aynı: burun ucundan istasyon (calculateCP / calculateCG). */
    private updateStabilityAnalysisCgCpDisplay(): void {
        const resultsContainer = document.getElementById('stabilityAnalysisResults');
        if (!resultsContainer) return;

        const cpCm = this.calculateCP();
        const cgCm = this.calculateCG();
        const cpStr = this.formatLength(cpCm / 100);
        const cgStr = this.formatLength(cgCm / 100);
        const smCal = this.getAverageStaticMarginCaliber();

        const rowHtml = (label: string, value: string) => `
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                        <span style="font-weight: 500;">${label}</span>
                        <span style="font-weight: 600; color: var(--primary-color);">${value}</span>
                    </div>`;

        resultsContainer.innerHTML = `<div style="display: flex; flex-direction: column; gap: 0.5rem; width: 100%;">
            ${rowHtml(this.translate.instant('designStudio.stability.cp'), cpStr)}
            ${rowHtml(this.translate.instant('designStudio.stability.cg'), cgStr)}
            ${rowHtml(this.translate.instant('designStudio.stability.staticMargin'), `${smCal.toFixed(2)} ${this.translate.instant('designStudio.stability.caliber')}`)}
        </div>`;
    }

    /**
     * Düşük Mach’ta (ilk %10 örnek) ortalama statik marj [caliber].
     * Roket özeti paneli ile aynı kaynak: getStabilityAnalysisParams + calculateStabilityAnalysis.
     */
    private getAverageStaticMarginCaliber(): number {
        try {
            const params = this.getStabilityAnalysisParams();
            const results = this.calculateStabilityAnalysis(params);
            const lowSpeedCount = Math.floor(results.SM.length * 0.1);
            if (lowSpeedCount <= 0) return 0;
            let avg_sm = 0;
            for (let i = 0; i < lowSpeedCount; i++) {
                avg_sm += results.SM[i];
            }
            return avg_sm / lowSpeedCount;
        } catch (e) {
            console.error('Error calculating static margin:', e);
            return 0;
        }
    }

    private getStabilityAnalysisParams(): any {
        // Get diameter (from first body tube or nose cone)
        let D = this.noseCone.diameter / 100; // cm to m
        if (this.bodyComponents.length > 0) {
            D = this.bodyComponents[0].diameter / 100; // cm to m
        }
        
        // Nose length
        const L_nose = this.noseCone.length / 100; // cm to m
        
        // Body length
        const bodyComponentsLength = this.bodyComponents.reduce((total, component) => {
            return total + component.length;
        }, 0);
        const L_body = bodyComponentsLength / 100; // cm to m
        
        // Map nose shape to MATLAB format
        let nose_type = 'ogive';
        const shapeMap: { [key: string]: string } = {
            'conical': 'conical',
            'ogive': 'ogive',
            'parabolic': 'parabolic',
            'haack': 'ogive', // Default to ogive for haack
            'elliptical': 'ogive' // Default to ogive for elliptical
        };
        nose_type = shapeMap[this.noseCone.shape] || 'ogive';
        
        // Fin parameters (use first fin set)
        let Nfin = 4;
        let root_chord = 0.20; // m
        let tip_chord = 0.10; // m
        let span = 0.15; // m
        let x_root_LE = 1.6; // m from nose tip
        let sweep_dist = 0.05; // m
        
        this.ensureActiveFin();
        if (this.fins && this.finsList.length > 0) {
            const fin = this.fins;
            Nfin = fin.count || 4;
            root_chord = fin.rootChord / 100; // cm to m
            tip_chord = fin.tipChord / 100; // cm to m
            span = fin.height / 100; // cm to m (height is semi-span)
            sweep_dist = (fin.sweepLength || 0) / 100; // cm to m
            x_root_LE = this.getFinRootLeadingEdgeStationFromNoseTipCm(fin) / 100;
        }
        
        // Center of Gravity position
        const x_cg = this.calculateCG() / 100; // cm to m
        
        return {
            D,
            L_nose,
            L_body,
            nose_type,
            Nfin,
            root_chord,
            tip_chord,
            span,
            x_root_LE,
            sweep_dist,
            x_cg
        };
    }

    private calculateStabilityAnalysis(cfg: any): any {
        // Extract parameters
        const {
            D,
            L_nose,
            L_body,
            nose_type,
            Nfin,
            root_chord,
            tip_chord,
            span,
            x_root_LE,
            sweep_dist,
            x_cg
        } = cfg;

        // Mach number range
        const M_vec = [];
        for (let i = 0; i <= 399; i++) {
            M_vec.push(0.01 + (i / 399) * (2.0 - 0.01));
        }

        // Geometric pre-calculations
        const R = D / 2;
        const A_ref = Math.PI * R * R;
        const Afin = 0.5 * (root_chord + tip_chord) * span;
        const gamma = Math.atan(sweep_dist / span);
        const AR = (2 * span * span) / Afin;
        
        // Fin aerodynamic center position
        const x_fin_ac_local = (sweep_dist / 3) * ((root_chord + 2 * tip_chord) / (root_chord + tip_chord)) +
            (1 / 6) * (root_chord + tip_chord - (root_chord * tip_chord) / (root_chord + tip_chord));
        const x_fin_ac = x_root_LE + x_fin_ac_local;

        // Nose aerodynamic center position
        let x_nose_ac = 0.5 * L_nose; // default
        switch (nose_type.toLowerCase()) {
            case 'conical':
                x_nose_ac = 0.666 * L_nose;
                break;
            case 'ogive':
                x_nose_ac = 0.466 * L_nose;
                break;
            case 'parabolic':
                x_nose_ac = 0.500 * L_nose;
                break;
            default:
                x_nose_ac = 0.500 * L_nose;
        }

        // Initialize result arrays
        const res = {
            M: [] as number[],
            Xnp: [] as number[],
            SM: [] as number[],
            CNa_total: [] as number[],
            CNa_fins: [] as number[],
            CNa_nose: [] as number[]
        };

        // Calculation loop
        for (let i = 0; i < M_vec.length; i++) {
            const M = M_vec[i];
            
            // Nose CNa calculation
            let CNa_nose = 2.0;
            if (M <= 0.9) {
                CNa_nose = 2.0;
            } else if (M > 0.9 && M <= 1.2) {
                CNa_nose = 2.0 + 0.5 * Math.sin(Math.PI * (M - 0.9) / 0.3);
            } else {
                CNa_nose = 2.0 / Math.pow(M, 0.8);
            }
            
            // Fin-body interference factors
            let K_fb = 1 + (R / (span + R));
            let K_bf = Math.pow(R / (span + R), 2);
            if (M > 1.0) {
                K_fb = 1 + (R / (span + R)) / M;
                K_bf = (Math.pow(R / (span + R), 2)) / M;
            }
            const interference = (K_fb + K_bf) * (Nfin / 2);

            // Fin CNa calculation
            let CNa_fin_1 = 0;
            if (M < 0.95) {
                const beta = Math.sqrt(Math.max(0.01, 1 - M * M));
                CNa_fin_1 = (2 * Math.PI * AR) / (2 + Math.sqrt(4 + Math.pow(AR * beta / Math.cos(gamma), 2)));
            } else if (M > 1.05) {
                const beta_s = Math.sqrt(M * M - 1);
                CNa_fin_1 = (4 / beta_s) * (1 - 1 / (2 * AR * beta_s));
                CNa_fin_1 = Math.max(CNa_fin_1, 0.1);
            } else {
                // Transonic interpolation
                const M1 = 0.95;
                const M2 = 1.05;
                const beta1 = Math.sqrt(1 - M1 * M1);
                const CNa1 = (2 * Math.PI * AR) / (2 + Math.sqrt(4 + Math.pow(AR * beta1 / Math.cos(gamma), 2)));
                const beta2 = Math.sqrt(M2 * M2 - 1);
                let CNa2 = (4 / beta2) * (1 - 1 / (2 * AR * beta2));
                CNa2 = Math.max(CNa2, 0.1);
                CNa_fin_1 = CNa1 + (CNa2 - CNa1) * (M - M1) / (M2 - M1);
            }
            
            const CNa_fins = CNa_fin_1 * (Afin / A_ref) * interference;
            
            // Body CNa
            let CNa_body = 2 / Math.max(1, M);
            CNa_body = Math.max(Math.min(CNa_body, 0.4), 0.05);
            const x_body_ac = L_nose + (L_body * 0.5);

            // Total CNa and neutral point
            const CNa_total = CNa_nose + CNa_fins + CNa_body;
            const X_np = (CNa_nose * x_nose_ac + CNa_fins * x_fin_ac + CNa_body * x_body_ac) / CNa_total;
            
            // Static margin
            const SM = (X_np - x_cg) / D;

            // Store results
            res.M.push(M);
            res.Xnp.push(X_np);
            res.SM.push(SM);
            res.CNa_total.push(CNa_total);
            res.CNa_fins.push(CNa_fins);
            res.CNa_nose.push(CNa_nose);
        }

        return res;
    }

    // PDF Modal methods
    getCurrentLanguage(): string {
        return this.currentLanguage;
    }

    openPdfModal(): void {
        const language = this.getCurrentLanguage();
        const pdfFileName = language === 'en' ? 'User Manual.pdf' : 'Kullanma Kılavuzu.pdf';
        this.selectedPdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
            `assets/pdf/rocket-designer/${language}/${pdfFileName}`
        );
        this.selectedPdfTitle = language === 'en' ? 'User Manual' : 'Kullanma Kılavuzu';
        this.isPdfModalOpen = true;
        this.updatePageScrollLock();
        setTimeout(() => {
            const pdfContent = document.querySelector('.pdf-modal-content') as HTMLElement | null;
            if (pdfContent) {
                this.makeModalResizable(pdfContent, { minWidth: 400, minHeight: 300 });
            }
        }, 0);
    }

    closePdfModal(): void {
        this.isPdfModalOpen = false;
        this.selectedPdfUrl = '';
        this.selectedPdfTitle = '';
        this.updatePageScrollLock();
    }

    // ========================================
    // BUCKLING ANALYSIS METHODS (MATLAB rocket structural tool)
    // ========================================

    openBucklingAnalysisModal(): void {
        const modal = document.getElementById('bucklingAnalysisModal');
        if (modal) {
            this.openFinOverlay(modal);
            this.setupBucklingAnalysisModalEvents();
            this.updateBucklingParamsUI();
            this.runBucklingAnalysis();
        }
    }

    private updateBucklingParamsUI(): void {
        const bs = this.bucklingSettings;
        const set = (id: string, value: number) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (el) el.value = String(value);
        };
        set('bucklingSafetyFactor', bs.safetyFactor);
        set('bucklingKdf', bs.kdf);
        set('bucklingDlf', bs.dlf);
    }

    private readBucklingParamsFromUI(): void {
        const cur = this.bucklingSettings;
        const parse = (id: string, current: number, fallback: number, min: number, max?: number) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) return current;
            let v = parseFloat(el.value);
            if (!Number.isFinite(v)) v = fallback;
            v = Math.max(min, v);
            if (max != null) v = Math.min(max, v);
            return v;
        };
        this.bucklingSettings = {
            safetyFactor: parse('bucklingSafetyFactor', cur.safetyFactor, 2.0, 1),
            kdf: parse('bucklingKdf', cur.kdf, 0.65, 0.01, 1),
            dlf: parse('bucklingDlf', cur.dlf, 1.5, 1)
        };
    }

    private onBucklingParamInput(): void {
        this.readBucklingParamsFromUI();
        this.runBucklingAnalysis();
    }

    openBucklingSimulationModal(): void {
        const modal = document.getElementById('bucklingSimulationModal');
        if (!modal) return;
        this.bucklingSimulationForView = null;
        this.cdr.detectChanges();
        this.readBucklingParamsFromUI();
        try {
            this.refreshBucklingSimulationFromDesign();
        } catch (e) {
            console.error('Buckling simulation preparation error:', e);
            this.bucklingSimulationForView = null;
        }
        this.openFinOverlay(modal);
        this.setupBucklingSimulationModalEvents();
        requestAnimationFrame(() => {
            this.cdr.detectChanges();
        });
    }

    private setupBucklingSimulationModalEvents(): void {
        const closeBtn = document.getElementById('closeBucklingSimulationModalBtn');
        const modal = document.getElementById('bucklingSimulationModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('bucklingSimulationModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('bucklingSimulationModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }
    }

    /** Build simulation payload from current rocket drawing (same source as Buckling Analysis). */
    private refreshBucklingSimulationFromDesign(): void {
        const totalWeightG = this.computeTotalRocketWeightGrams();
        if (!this.trajectoryResult) {
            this.runTrajectoryRk4(totalWeightG);
        }
        const params = this.getBucklingAnalysisParams(totalWeightG);
        if (!params) {
            this.bucklingSimulationForView = null;
            return;
        }
        const results = this.calculateBucklingAnalysis(params);
        this.bucklingSimulationForView = this.buildBucklingSimulationResult(params, results);
    }

    private buildBucklingSimulationResult(params: any, results: any): BucklingSimulationResult {
        const Pa = results.P_design;
        const Pcr = Math.min(results.Pcr_shell, results.Pcr_euler);
        let delta_buckling_mm = 0;
        if (Pa >= Pcr && Pcr > 0) {
            delta_buckling_mm = Math.sqrt(Pa / Pcr - 1) * params.L * 1000;
        }
        return {
            materialName: results.selected_material,
            E_GPa: results.E / 1e9,
            nu: results.nu,
            sigma_y_MPa: results.sigma_y / 1e6,
            rho_kgm3: results.rho,
            r_mm: params.r_mm,
            L_mm: params.L_mm,
            Pa_N: Pa,
            KDF: params.KDF ?? this.bucklingSettings.kdf,
            SDF: 1.0,
            FS_target: params.FS ?? this.bucklingSettings.safetyFactor,
            t_min_mm: params.t_mm,
            sigma_cr_min: results.sigma_shell_cr,
            tahmini_agirlik_kg: results.mass_shell,
            delta_L_mm: results.delta_axial * 1000,
            delta_buckling_mm,
            Pcr,
            isSafe: results.safe,
            bucklingOccurs: Pa >= Pcr
        };
    }

    private setupBucklingAnalysisModalEvents(): void {
        const closeBtn = document.getElementById('closeBucklingAnalysisModalBtn');
        const modal = document.getElementById('bucklingAnalysisModal');
        const modalContent = modal?.querySelector('.fin-modal-content') as HTMLElement;

        if (closeBtn) {
            closeBtn.onclick = () => this.closeModal('bucklingAnalysisModal');
        }
        if (modal) {
            modal.onclick = (e) => {
                if (e.target === modal) {
                    this.closeModal('bucklingAnalysisModal');
                }
            };
        }
        if (modalContent) {
            this.makeModalDraggable(modalContent);
        }

        ['bucklingSafetyFactor', 'bucklingKdf', 'bucklingDlf'].forEach(id => {
            const input = document.getElementById(id) as HTMLInputElement | null;
            if (!input || input.dataset.bucklingBound === '1') return;
            input.dataset.bucklingBound = '1';
            input.addEventListener('change', () => this.onBucklingParamInput());
        });
    }

    private runBucklingAnalysis(): void {
        try {
            const totalWeightG = this.computeTotalRocketWeightGrams();
            if (!this.trajectoryResult) {
                this.runTrajectoryRk4(totalWeightG);
            }
            const params = this.getBucklingAnalysisParams(totalWeightG);
            if (!params) {
                this.updateBucklingAnalysisDisplay(null, null);
                return;
            }
            const results = this.calculateBucklingAnalysis(params);
            this.updateBucklingAnalysisDisplay(params, results);
        } catch (error) {
            console.error('Buckling Analysis calculation error:', error);
            this.updateBucklingAnalysisDisplay(null, null);
        }
    }

    /** Total wet mass [g] — same components as updateTotalRocketProperties. */
    private computeTotalRocketWeightGrams(): number {
        let totalWeight = 0;
        const noseConeVolume = this.calculateNoseConeVolume();
        const noseConeMaterialProps = this.getMaterialProperties(this.noseCone.material);
        totalWeight += noseConeVolume * noseConeMaterialProps.density;

        this.bodyComponents.forEach(component => {
            let componentVolume = 0;
            if (component.type === 'bodyTube') {
                componentVolume = this.calculateBodyTubeVolume(component);
            } else if (component.type === 'transition') {
                componentVolume = this.calculateTransitionVolume(component);
            }
            const componentMaterialProps = this.getMaterialProperties(component.material);
            totalWeight += componentVolume * componentMaterialProps.density;
        });

        if (this.finsList.length > 0) {
            this.finsList.forEach(fin => {
                let finArea = 0;
                if (fin.type === 'custom' && fin.customPoints && fin.customPoints.length > 0) {
                    let area = 0;
                    for (let i = 0; i < fin.customPoints.length; i++) {
                        const j = (i + 1) % fin.customPoints.length;
                        area += fin.customPoints[i].x * fin.customPoints[j].y;
                        area -= fin.customPoints[j].x * fin.customPoints[i].y;
                    }
                    finArea = Math.abs(area) / 2;
                } else {
                    finArea = (fin.rootChord + fin.tipChord) / 2 * fin.height;
                }
                const finVolumePerFin = finArea * (fin.thickness / 10);
                const materialProps = this.getMaterialProperties(fin.material);
                totalWeight += finVolumePerFin * materialProps.density * fin.count;
            });
        }

        totalWeight += this.engine.totalWeight;

        this.internalComponents.forEach(component => {
            let componentWeight = 0;
            let componentVolume = 0;
            if (component.type === 'avionicsPart' && (component.shape === 'square' || component.shape === 'diamond')) {
                component.shape = 'rectangle';
            }
            switch (component.type) {
                case 'innerTube':
                    componentVolume = this.calculateInnerTubeVolume(component);
                    componentWeight = componentVolume * this.getMaterialProperties(component.material).density;
                    break;
                case 'bulkhead':
                    componentVolume = this.calculateBulkheadVolume(component);
                    componentWeight = componentVolume * this.getMaterialProperties(component.material).density;
                    break;
                case 'engineBlock':
                    componentVolume = this.calculateEngineBlockVolume(component);
                    componentWeight = componentVolume * this.getMaterialProperties(component.material).density;
                    break;
                case 'parachute':
                    componentWeight = this.getParachuteTotalMassGrams(component);
                    break;
                case 'shockCord': {
                    const shockCordLength = component.length || 0;
                    const shockCordRadius = 0.15;
                    componentVolume = Math.PI * shockCordRadius * shockCordRadius * shockCordLength;
                    componentWeight = componentVolume * 1.15;
                    break;
                }
                case 'massComponent':
                    componentWeight = component.mass || 0;
                    break;
                case 'avionicsPart': {
                    const avionicsWidth = component.width || 0;
                    const avionicsHeight = component.height || 0;
                    const avionicsThickness = 0.2;
                    let avionicsArea = avionicsWidth * avionicsHeight;
                    if (component.shape === 'circle') {
                        const radius = Math.min(avionicsWidth, avionicsHeight) / 2;
                        avionicsArea = Math.PI * radius * radius;
                    } else if (component.shape === 'triangle') {
                        avionicsArea = (avionicsWidth * avionicsHeight) / 2;
                    }
                    componentVolume = avionicsArea * avionicsThickness;
                    componentWeight = componentVolume * 1.5;
                    break;
                }
            }
            totalWeight += componentWeight;
        });

        return totalWeight;
    }

    private getBucklingBodyShellFromDrawing(): {
        r_mm: number;
        L_mm: number;
        t_mm: number;
        material: string;
        materialName: string;
    } | null {
        const bodyTubes = this.bodyComponents.filter(c => c.type === 'bodyTube');
        const shells = bodyTubes.length > 0 ? bodyTubes : this.bodyComponents;
        if (shells.length === 0) {
            return null;
        }

        let lenSum = 0;
        let tWeighted = 0;
        let diamMax = 0;
        const materialWeights: { [key: string]: number } = {};

        shells.forEach(c => {
            const len = c.length || 0;
            lenSum += len;
            tWeighted += (c.wallThickness || 0) * len;
            diamMax = Math.max(diamMax, c.diameter || 0);
            const mat = c.material || 'plastic';
            materialWeights[mat] = (materialWeights[mat] || 0) + len;
        });

        if (lenSum <= 0 || diamMax <= 0) {
            return null;
        }

        let dominantMaterial = shells[0].material || 'plastic';
        let maxMatLen = 0;
        for (const mat of Object.keys(materialWeights)) {
            if (materialWeights[mat] > maxMatLen) {
                maxMatLen = materialWeights[mat];
                dominantMaterial = mat;
            }
        }

        const matProps = this.getMaterialProperties(dominantMaterial);
        return {
            r_mm: diamMax / 2,
            L_mm: lenSum,
            t_mm: tWeighted / lenSum,
            material: dominantMaterial,
            materialName: matProps.name || dominantMaterial
        };
    }

    private getMaxAccelerationGForBuckling(totalWeightG: number): number {
        const res = this.trajectoryResult;
        const g = res?.launchG ?? 9.81;
        let maxG = 1;

        if (res && res.Thrust && res.Mass) {
            for (let i = 0; i < res.t.length; i++) {
                const T = res.Thrust[i] ?? 0;
                const m = res.Mass[i] ?? 0;
                if (m > 1e-6 && T > 0) {
                    maxG = Math.max(maxG, T / (m * g) + 1);
                }
            }
        }

        const wetKg = totalWeightG / 1000;
        if (this.engine?.thrust > 0 && wetKg > 1e-6) {
            maxG = Math.max(maxG, this.engine.thrust / (wetKg * g) + 1);
        }

        return Math.max(maxG, 1);
    }

    private getBucklingAnalysisParams(totalWeightG: number): any | null {
        const shell = this.getBucklingBodyShellFromDrawing();
        if (!shell) {
            return null;
        }

        const matProps = this.getMaterialProperties(shell.material);
        const lc = this.launchConditions || {
            altitudeGround: 970,
            windSpeedAvg: 2.0
        };
        const traj = this.trajectoryResult;
        const Mach = traj?.maxMach ?? 0.3;
        const altitude = (lc.altitudeGround ?? 0) + (traj?.apogee ?? 0);
        const mass_rocket = totalWeightG / 1000;
        const max_acceleration_g = this.getMaxAccelerationGForBuckling(totalWeightG);
        const bs = this.bucklingSettings;
        const FS = Math.max(1, bs?.safetyFactor ?? 2.0);
        const KDF = Math.max(1e-6, Math.min(1, bs?.kdf ?? 0.65));
        const DLF = Math.max(1, bs?.dlf ?? 1.5);

        const r = shell.r_mm / 1000;
        const L = shell.L_mm / 1000;
        const t = shell.t_mm / 1000;

        const windSpeed = lc.windSpeedAvg ?? 2.0;
        const rho_air0 = 1.225;
        const wind_force = 0.5 * rho_air0 * windSpeed * windSpeed * (2 * r * L) * 0.8;

        return {
            selected_material: shell.materialName,
            materialKey: shell.material,
            E: matProps.youngModulus * 1e9,
            nu: matProps.poissonRatio,
            sigma_y: matProps.yieldStrength * 1e6,
            rho: matProps.density * 1000,
            r_mm: shell.r_mm,
            L_mm: shell.L_mm,
            t_mm: shell.t_mm,
            r,
            L,
            t,
            mass_rocket,
            max_acceleration_g,
            Mach,
            altitude,
            wind_force,
            FS,
            KDF,
            DLF
        };
    }

    private calculateBucklingAnalysis(params: any): any {
        const {
            selected_material,
            E,
            nu,
            sigma_y,
            rho,
            r,
            L,
            t,
            t_mm,
            mass_rocket,
            max_acceleration_g,
            Mach,
            altitude,
            wind_force,
            FS,
            KDF,
            DLF
        } = params;

        const rho_air0 = 1.225;
        const H = 8500;
        const rho_air = rho_air0 * Math.exp(-altitude / H);
        const a = 340;
        const velocity = Mach * a;
        const q = 0.5 * rho_air * velocity * velocity;

        const P_axial = mass_rocket * max_acceleration_g * 9.81;
        const P_design = P_axial * DLF * FS;

        const shell_constant = (2 * Math.PI * E) / Math.sqrt(3 * (1 - nu * nu));

        const thin_shell_ratio = t / r;
        const A = 2 * Math.PI * r * t;
        const I = Math.PI * r * r * r * t;

        const Pcr_shell = KDF * shell_constant * (t * t / r);
        const sigma_shell_cr = Pcr_shell / A;

        const K = 2.0;
        const Pcr_euler = (Math.PI * Math.PI * E * I) / ((K * L) * (K * L));

        const sigma_axial = P_design / A;
        const M = wind_force * L;
        const sigma_bending = (M * r) / I;
        const sigma_total = sigma_axial + sigma_bending;
        const delta_axial = (P_design * L) / (A * E);

        const volume_shell = 2 * Math.PI * r * t * L;
        const mass_shell = volume_shell * rho;
        const structural_index = mass_shell > 0 ? Pcr_shell / mass_shell : 0;

        const margin_shell = P_design > 0 ? Pcr_shell / P_design : 0;
        const margin_euler = P_design > 0 ? Pcr_euler / P_design : 0;
        const margin_yield = sigma_total > 0 ? sigma_y / sigma_total : 0;

        let safe = true;
        const statusMessages: string[] = [];
        if (thin_shell_ratio > 0.05) {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.warnThinShell'));
        }
        if (margin_shell < 1) {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.failShell'));
            safe = false;
        }
        if (margin_euler < 1) {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.failEuler'));
            safe = false;
        }
        if (margin_yield < 1) {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.failYield'));
            safe = false;
        }
        if (safe) {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.success'));
        } else {
            statusMessages.push(this.translate.instant('designStudio.bucklingModal.notSafe'));
        }

        return {
            selected_material,
            E,
            nu,
            sigma_y,
            rho,
            r,
            L,
            t,
            t_mm,
            thin_shell_ratio,
            Mach,
            velocity,
            q,
            P_design,
            FS,
            KDF,
            DLF,
            wind_force,
            M,
            Pcr_shell,
            Pcr_euler,
            margin_shell,
            margin_euler,
            sigma_axial,
            sigma_bending,
            sigma_total,
            margin_yield,
            delta_axial,
            mass_shell,
            structural_index,
            safe,
            statusMessages
        };
    }

    private updateBucklingAnalysisDisplay(params: any | null, results: any | null): void {
        const resultsContainer = document.getElementById('bucklingAnalysisResults');
        if (!resultsContainer) return;

        const rowHtml = (label: string, value: string) => `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; background: var(--bg-tertiary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); width: 100%; min-width: 100%; box-sizing: border-box;">
                <span style="font-weight: 500;">${label}</span>
                <span style="font-weight: 600; color: var(--primary-color);">${value}</span>
            </div>`;

        const sectionTitle = (title: string) =>
            `<h4 class="fin-modal-analysis-subtitle" style="margin-top: 0.75rem;">${title}</h4>`;

        if (!params || !results) {
            resultsContainer.innerHTML = `<p style="text-align: center; color: var(--text-secondary); padding: 2rem;">${this.translate.instant('designStudio.bucklingModal.missingBody')}</p>`;
            return;
        }

        const fmtLenMm = (m: number) => this.formatLength(m);
        const fmtForce = (n: number) => `${n.toFixed(2)} N`;
        const fmtStress = (pa: number) => `${(pa / 1e6).toFixed(2)} MPa`;
        const fmtMass = (kg: number) => {
            const converted = this.convertMassFromMKS(kg);
            const sym = this.getUnitSystemInfo().massSymbol;
            return `${converted.toFixed(3)} ${sym}`;
        };

        let html = '<div style="display: flex; flex-direction: column; gap: 0.5rem; width: 100%;">';

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionMaterial'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.material'), results.selected_material);
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.youngModulus'), `${(results.E / 1e9).toFixed(2)} GPa`);
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.yieldStrength'), `${(results.sigma_y / 1e6).toFixed(2)} MPa`);
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.density'), `${results.rho.toFixed(1)} kg/m³`);

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionParams'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.safetyFactor'), results.FS.toFixed(2));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.kdf'), results.KDF.toFixed(3));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.dlf'), results.DLF.toFixed(2));

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionLoads'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.axialDesignLoad'), fmtForce(results.P_design));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.windForce'), fmtForce(results.wind_force));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.bendingMoment'), `${results.M.toFixed(2)} N·m`);

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionBuckling'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.shellBucklingLoad'), fmtForce(results.Pcr_shell));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.eulerBucklingLoad'), fmtForce(results.Pcr_euler));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.shellMargin'), results.margin_shell.toFixed(2));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.eulerMargin'), results.margin_euler.toFixed(2));

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionStress'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.axialStress'), fmtStress(results.sigma_axial));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.bendingStress'), fmtStress(results.sigma_bending));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.combinedStress'), fmtStress(results.sigma_total));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.yieldMargin'), results.margin_yield.toFixed(2));

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionDeformation'));
        html += rowHtml(
            this.translate.instant('designStudio.bucklingModal.axialShortening'),
            fmtLenMm(results.delta_axial)
        );

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionMass'));
        html += rowHtml(this.translate.instant('designStudio.bucklingModal.shellMass'), fmtMass(results.mass_shell));

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionEfficiency'));
        html += rowHtml(
            this.translate.instant('designStudio.bucklingModal.efficiencyIndex'),
            results.structural_index.toFixed(2)
        );

        html += sectionTitle(this.translate.instant('designStudio.bucklingModal.sectionStatus'));
        const statusColor = results.safe ? 'var(--success-color, #4caf50)' : 'var(--danger-color, #f44336)';
        results.statusMessages.forEach((msg: string) => {
            html += `<p style="padding: 0.75rem 1rem; margin: 0; border-radius: var(--radius-sm); background: var(--bg-tertiary); border: 1px solid var(--border-color); color: ${statusColor}; font-weight: 500;">${msg}</p>`;
        });

        html += '</div>';
        resultsContainer.innerHTML = html;
    }

}
