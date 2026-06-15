import { Component, OnInit, OnDestroy, ElementRef, Renderer2, HostListener } from '@angular/core';
import { RouterModule, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { UnitSystemService, UnitSystem } from '../services/unit-system.service';
import { ModalService } from '../services/modal.service';
import { Subscription } from 'rxjs';
import { TranslateModule, TranslateService, LangChangeEvent } from '@ngx-translate/core';
import { embedAssetUrl } from '../../core/embed-asset-base';

@Component({
  selector: 'app-navbar',
  templateUrl: './navbar.html',
  styleUrls: ['./navbar.css'],
  imports: [RouterModule, CommonModule, TranslateModule],
  standalone: true
})
export class NavbarComponent implements OnInit, OnDestroy {
  readonly logoSrc = embedAssetUrl('assets/213technic.png');
  currentLanguage = 'en';
  currentUnitSystem: UnitSystem = 'MKS';
  activeDropdown: string | null = null;
  analysisMenuOpen = false;
  isModalOpen = false;
  private dropdownElement: HTMLElement | null = null;
  private hideTimeout: any = null;
  private unitSystemSubscription?: Subscription;
  private modalSubscription?: Subscription;
  private languageSubscription?: Subscription;

  constructor(
    private elementRef: ElementRef, 
    private renderer: Renderer2, 
    private router: Router,
    private unitSystemService: UnitSystemService,
    private modalService: ModalService,
    private translate: TranslateService
  ) {}

  ngOnInit() {
    this.currentLanguage = this.translate.getCurrentLang() || localStorage.getItem('selectedLanguage') || 'en';
    this.languageSubscription = this.translate.onLangChange.subscribe((ev: LangChangeEvent) => {
      this.currentLanguage = ev.lang;
    });

    // Unit system subscription
    this.unitSystemSubscription = this.unitSystemService.currentUnitSystem$.subscribe(
      (unitSystem) => {
        this.currentUnitSystem = unitSystem;
      }
    );


    // Modal subscription
    this.modalSubscription = this.modalService.isModalOpen$.subscribe(
      (isOpen) => {
        this.isModalOpen = isOpen;
      }
    );
  }

  ngOnDestroy() {
    this.removeDropdown();
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
    }
    if (this.unitSystemSubscription) {
      this.unitSystemSubscription.unsubscribe();
    }
    if (this.modalSubscription) {
      this.modalSubscription.unsubscribe();
    }
    if (this.languageSubscription) {
      this.languageSubscription.unsubscribe();
    }
  }


  showUnitSystemDropdown(event: MouseEvent) {
    // Önceki timeout'u temizle
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
    
    this.removeDropdown(); // Önceki dropdown'ı temizle
    
    const triggerElement = event.currentTarget as HTMLElement;
    const rect = triggerElement.getBoundingClientRect();
    
    this.createUnitSystemDropdown(rect);
    this.activeDropdown = 'unitSystem';
  }

  hideDropdown(dropdownType: string) {
    if (this.activeDropdown === dropdownType) {
      // Hemen kapatmak yerine kısa bir delay ekle
      this.hideTimeout = setTimeout(() => {
        this.removeDropdown();
        this.activeDropdown = null;
        this.hideTimeout = null;
      }, 150); // 150ms delay
    }
  }

  cancelHideDropdown() {
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
  }


  private createUnitSystemDropdown(triggerRect: DOMRect) {
    const dropdown = this.renderer.createElement('div');
    this.renderer.addClass(dropdown, 'dynamic-dropdown-menu');
    this.renderer.addClass(dropdown, 'show');
    
    // Unit system dropdown içeriğini oluştur
    const menuItems = this.getDropdownItems('unitSystem');
    menuItems.forEach(item => {
      const link = this.renderer.createElement('a');
      this.renderer.addClass(link, 'dropdown-item');
      this.renderer.setStyle(link, 'cursor', 'pointer');
      
      const text = this.renderer.createElement('span');
      this.renderer.addClass(text, 'nav-text');
      this.renderer.setProperty(text, 'textContent', item.text);
      
      this.renderer.appendChild(link, text);
      this.renderer.appendChild(dropdown, link);
      
      // Click event handler ekle - sadece value property'si olan itemlar için
      if ('value' in item) {
        this.renderer.listen(link, 'click', (event) => {
          event.preventDefault();
          this.unitSystemService.setUnitSystem(item.value as UnitSystem);
          this.currentUnitSystem = item.value as UnitSystem;
          
          // Global event dispatch for other components
          window.dispatchEvent(new CustomEvent('unitSystemChange', { 
            detail: { 
              unitSystem: item.value,
              unitSystemInfo: this.unitSystemService.getUnitSystemInfo(item.value as UnitSystem)
            } 
          }));
          
          this.removeDropdown();
          this.activeDropdown = null;
        });
      }
    });

    this.renderer.setStyle(dropdown, 'position', 'fixed');
    this.renderer.setStyle(dropdown, 'z-index', '9999');
    /* İlk karede (0,0) bırakma — transition ile ekranın solundan kayma görünür; tetik altına yaklaşık konum */
    const prelim = this.getPreliminaryUnitDropdownPosition(triggerRect);
    this.renderer.setStyle(dropdown, 'left', `${prelim.left}px`);
    this.renderer.setStyle(dropdown, 'top', `${prelim.top}px`);

    // Hover eventi ekle - dropdown menüye hover yapıldığında açık kalsın
    this.renderer.listen(dropdown, 'mouseenter', () => {
      this.cancelHideDropdown(); // Kapatma timeout'unu iptal et
      this.activeDropdown = 'unitSystem';
    });
    
    this.renderer.listen(dropdown, 'mouseleave', () => {
      this.hideDropdown('unitSystem');
    });
    
    // Body'ye ekle; layout sonrası görünür alana sıkıştır (mobilde taşma / kenara kayma)
    this.renderer.appendChild(document.body, dropdown);
    this.dropdownElement = dropdown;
    requestAnimationFrame(() => this.clampUnitDropdownToViewport(dropdown, triggerRect));
  }

  /** DOM’a eklemeden önce: genişlik/yükseklik ölçülemez; CSS min-width ile yaklaşık kutu — clamp rAF’te düzeltir */
  private getPreliminaryUnitDropdownPosition(triggerRect: DOMRect): { left: number; top: number } {
    const margin = 10;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 800;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 600;
    const wGuess = Math.min(280, vw - 2 * margin);
    const hGuess = 220;
    let left = triggerRect.left;
    let top = triggerRect.bottom + 8;
    left = Math.max(margin, Math.min(left, vw - wGuess - margin));
    if (left + wGuess > vw - margin) {
      left = Math.max(margin, triggerRect.right - wGuess);
    }
    left = Math.max(margin, Math.min(left, vw - wGuess - margin));
    if (top + hGuess > vh - margin) {
      top = Math.max(margin, triggerRect.top - hGuess - 8);
    }
    top = Math.max(margin, Math.min(top, vh - hGuess - margin));
    return { left: Math.round(left), top: Math.round(top) };
  }

  /** Birim menüsünü viewport içinde tut (sağ/sol ve alt taşma) */
  private clampUnitDropdownToViewport(dropdown: HTMLElement, triggerRect: DOMRect): void {
    if (this.dropdownElement !== dropdown) return;
    const margin = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dRect = dropdown.getBoundingClientRect();
    const w = dRect.width;
    const h = dRect.height;
    let left = triggerRect.left;
    let top = triggerRect.bottom + 8;

    left = Math.max(margin, Math.min(left, vw - w - margin));
    if (left + w > vw - margin) {
      left = Math.max(margin, triggerRect.right - w);
    }
    left = Math.max(margin, Math.min(left, vw - w - margin));

    if (top + h > vh - margin) {
      top = Math.max(margin, triggerRect.top - h - 8);
    }
    top = Math.max(margin, Math.min(top, vh - h - margin));

    this.renderer.setStyle(dropdown, 'left', `${Math.round(left)}px`);
    this.renderer.setStyle(dropdown, 'top', `${Math.round(top)}px`);
  }

  private getDropdownItems(dropdownType: string) {
    if (dropdownType === 'unitSystem') {
      return [
        { value: 'MKS', text: this.getUnitSystemDisplayName('MKS', true) },
        { value: 'MMGS', text: this.getUnitSystemDisplayName('MMGS', true) },
        { value: 'IPS', text: this.getUnitSystemDisplayName('IPS', true) },
        { value: 'CMGS', text: this.getUnitSystemDisplayName('CMGS', true) }
      ];
    }
    return [];
  }

  private removeDropdown() {
    if (this.dropdownElement) {
      this.renderer.removeChild(document.body, this.dropdownElement);
      this.dropdownElement = null;
    }
  }

  switchLanguage(lang: string) {
    this.currentLanguage = lang;
    this.translate.use(lang);
    localStorage.setItem('selectedLanguage', lang);
    window.dispatchEvent(new CustomEvent('languageChange', { detail: lang }));
  }


  getUnitSystemDisplayName(unitSystem: UnitSystem, isDropdown: boolean = false): string {
    // Translation keys for unit system names
    const translationKeys = {
      'en': {
        'MKS': {
          short: 'unitSystem.MKS.short',
          long: 'unitSystem.MKS.long'
        },
        'MMGS': {
          short: 'unitSystem.MMGS.short',
          long: 'unitSystem.MMGS.long'
        },
        'IPS': {
          short: 'unitSystem.IPS.short',
          long: 'unitSystem.IPS.long'
        },
        'CMGS': {
          short: 'unitSystem.CMGS.short',
          long: 'unitSystem.CMGS.long'
        }
      },
      'tr': {
        'MKS': {
          short: 'unitSystem.MKS.short',
          long: 'unitSystem.MKS.long'
        },
        'MMGS': {
          short: 'unitSystem.MMGS.short',
          long: 'unitSystem.MMGS.long'
        },
        'IPS': {
          short: 'unitSystem.IPS.short',
          long: 'unitSystem.IPS.long'
        },
        'CMGS': {
          short: 'unitSystem.CMGS.short',
          long: 'unitSystem.CMGS.long'
        }
      }
    };

    const currentLang = this.currentLanguage as 'en' | 'tr';
    const translationKey = translationKeys[currentLang][unitSystem];
    const key = isDropdown ? translationKey.long : translationKey.short;
    return this.translate.instant(key);
  }

  @HostListener('document:click')
  closeAnalysisMenus(): void {
    this.analysisMenuOpen = false;
  }

  toggleAnalysisHub(event: Event): void {
    event.stopPropagation();
    this.analysisMenuOpen = !this.analysisMenuOpen;
  }

  openAnalysisTool(
    tool:
      | 'launch'
      | 'weights'
      | 'trajectory'
      | 'trajectory2d'
      | 'cd'
      | 'stability'
      | 'buckling'
      | 'bucklingSim',
    event: Event
  ): void {
    event.stopPropagation();
    this.analysisMenuOpen = false;
    switch (tool) {
      case 'launch':
        this.onLaunchConditionsClick();
        break;
      case 'weights':
        this.onWeightSummaryClick();
        break;
      case 'trajectory':
        this.onTrajectoryAnalysisClick();
        break;
      case 'trajectory2d':
        this.onTrajectory2dSimulationClick();
        break;
      case 'cd':
        this.onCdAnalysisClick();
        break;
      case 'stability':
        this.onStabilityAnalysisClick();
        break;
      case 'buckling':
        this.onBucklingAnalysisClick();
        break;
      case 'bucklingSim':
        this.onBucklingSimulationClick();
        break;
    }
  }

  onTrajectoryAnalysisClick() {
    window.dispatchEvent(new CustomEvent('openTrajectoryAnalysis'));
  }

  onTrajectory2dSimulationClick() {
    window.dispatchEvent(new CustomEvent('openTrajectory2dSimulation'));
  }

  onWeightSummaryClick() {
    window.dispatchEvent(new CustomEvent('openWeightSummary'));
  }

  onCdAnalysisClick() {
    window.dispatchEvent(new CustomEvent('openCdAnalysis'));
  }

  onLaunchConditionsClick() {
    window.dispatchEvent(new CustomEvent('openLaunchConditions'));
  }

  onStabilityAnalysisClick() {
    window.dispatchEvent(new CustomEvent('openStabilityAnalysis'));
  }

  onBucklingAnalysisClick() {
    window.dispatchEvent(new CustomEvent('openBucklingAnalysis'));
  }

  onBucklingSimulationClick() {
    window.dispatchEvent(new CustomEvent('openBucklingSimulation'));
  }
}
