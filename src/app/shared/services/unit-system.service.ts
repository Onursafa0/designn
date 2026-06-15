import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

export type UnitSystem = 'MKS' | 'MMGS' | 'IPS' | 'CMGS';

export interface UnitSystemInfo {
  name: string;
  lengthUnit: string;
  massUnit: string;
  timeUnit: string;
  lengthSymbol: string;
  massSymbol: string;
  timeSymbol: string;
  velocitySymbol: string;
  forceSymbol: string;
  densitySymbol: string;
  areaSymbol: string;
  angularVelocitySymbol: string;
  momentOfInertiaSymbol: string;
  accelerationSymbol: string;
  pressureSymbol: string;
}

@Injectable({
  providedIn: 'root'
})
export class UnitSystemService {
  private readonly STORAGE_KEY = 'selectedUnitSystem';
  private readonly DEFAULT_UNIT_SYSTEM: UnitSystem = 'MKS';
  
  private currentUnitSystemSubject = new BehaviorSubject<UnitSystem>(this.DEFAULT_UNIT_SYSTEM);
  public currentUnitSystem$ = this.currentUnitSystemSubject.asObservable();

  private readonly unitSystemInfo: Record<UnitSystem, UnitSystemInfo> = {
    MKS: {
      name: 'MKS',
      lengthUnit: 'metre',
      massUnit: 'kilogram',
      timeUnit: 'saniye',
      lengthSymbol: 'm',
      massSymbol: 'kg',
      timeSymbol: 's',
      velocitySymbol: 'm/s',
      forceSymbol: 'N',
      densitySymbol: 'kg/m³',
      areaSymbol: 'm²',
      angularVelocitySymbol: 'rad/s',
      momentOfInertiaSymbol: 'kg·m²',
      accelerationSymbol: 'm/s²',
      pressureSymbol: 'Pa'
    },
    MMGS: {
      name: 'MMGS',
      lengthUnit: 'milimetre',
      massUnit: 'gram',
      timeUnit: 'saniye',
      lengthSymbol: 'mm',
      massSymbol: 'g',
      timeSymbol: 's',
      velocitySymbol: 'mm/s',
      forceSymbol: 'mN',
      densitySymbol: 'g/mm³',
      areaSymbol: 'mm²',
      angularVelocitySymbol: 'rad/s',
      momentOfInertiaSymbol: 'g·mm²',
      accelerationSymbol: 'mm/s²',
      pressureSymbol: 'Pa'
    },
    IPS: {
      name: 'IPS',
      lengthUnit: 'inç',
      massUnit: 'pound',
      timeUnit: 'saniye',
      lengthSymbol: 'in',
      massSymbol: 'lb',
      timeSymbol: 's',
      velocitySymbol: 'in/s',
      forceSymbol: 'lbf',
      densitySymbol: 'lb/in³',
      areaSymbol: 'in²',
      angularVelocitySymbol: 'rad/s',
      momentOfInertiaSymbol: 'lb·in²',
      accelerationSymbol: 'in/s²',
      pressureSymbol: 'psi'
    },
    CMGS: {
      name: 'CMGS',
      lengthUnit: 'santimetre',
      massUnit: 'gram',
      timeUnit: 'saniye',
      lengthSymbol: 'cm',
      massSymbol: 'g',
      timeSymbol: 's',
      velocitySymbol: 'cm/s',
      forceSymbol: 'dyn',
      densitySymbol: 'g/cm³',
      areaSymbol: 'cm²',
      angularVelocitySymbol: 'rad/s',
      momentOfInertiaSymbol: 'g·cm²',
      accelerationSymbol: 'cm/s²',
      pressureSymbol: 'Ba'
    }
  };

  constructor() {
    this.initializeUnitSystem();
  }

  private initializeUnitSystem(): void {
    const savedUnitSystem = localStorage.getItem(this.STORAGE_KEY) as UnitSystem;
    if (savedUnitSystem && this.isValidUnitSystem(savedUnitSystem)) {
      this.currentUnitSystemSubject.next(savedUnitSystem);
    } else {
      this.setUnitSystem(this.DEFAULT_UNIT_SYSTEM);
    }
  }

  private isValidUnitSystem(unitSystem: string): unitSystem is UnitSystem {
    return ['MKS', 'MMGS', 'IPS', 'CMGS'].includes(unitSystem);
  }

  public getCurrentUnitSystem(): UnitSystem {
    return this.currentUnitSystemSubject.value;
  }

  public setUnitSystem(unitSystem: UnitSystem): void {
    this.currentUnitSystemSubject.next(unitSystem);
    localStorage.setItem(this.STORAGE_KEY, unitSystem);
  }

  public getUnitSystemInfo(unitSystem?: UnitSystem): UnitSystemInfo {
    const system = unitSystem || this.getCurrentUnitSystem();
    return this.unitSystemInfo[system];
  }

  public getAllUnitSystems(): UnitSystemInfo[] {
    return Object.values(this.unitSystemInfo);
  }

  // ========================================
  // DÖNÜŞÜM FONKSİYONLARI
  // ========================================

  /**
   * Uzunluk dönüşümleri
   * Tüm hesaplamalar MKS (metre) bazında yapılır
   */
  
  // MKS'den diğer sistemlere dönüşüm
  public convertLengthFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // metre
      case 'MMGS':
        return value * 1000; // metre -> milimetre
      case 'IPS':
        return value * 39.3701; // metre -> inç
      case 'CMGS':
        return value * 100; // metre -> santimetre
      default:
        return value;
    }
  }

  // Diğer sistemlerden MKS'ye dönüşüm
  public convertLengthToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // metre
      case 'MMGS':
        return value / 1000; // milimetre -> metre
      case 'IPS':
        return value / 39.3701; // inç -> metre
      case 'CMGS':
        return value / 100; // santimetre -> metre
      default:
        return value;
    }
  }

  /**
   * Kütle dönüşümleri
   * Tüm hesaplamalar MKS (kilogram) bazında yapılır
   */
  
  // MKS'den diğer sistemlere dönüşüm
  public convertMassFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // kilogram
      case 'MMGS':
        return value * 1000; // kilogram -> gram
      case 'IPS':
        return value * 2.20462; // kilogram -> pound
      case 'CMGS':
        return value * 1000; // kilogram -> gram
      default:
        return value;
    }
  }

  // Diğer sistemlerden MKS'ye dönüşüm
  public convertMassToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // kilogram
      case 'MMGS':
        return value / 1000; // gram -> kilogram
      case 'IPS':
        return value / 2.20462; // pound -> kilogram
      case 'CMGS':
        return value / 1000; // gram -> kilogram
      default:
        return value;
    }
  }

  /**
   * Zaman dönüşümleri
   * Tüm sistemlerde saniye kullanılır, dönüşüm gerekmez
   */
  public convertTime(value: number, fromSystem: UnitSystem, toSystem: UnitSystem): number {
    // Tüm sistemlerde saniye kullanıldığı için dönüşüm gerekmez
    return value;
  }

  /**
   * Hız dönüşümleri (m/s -> mm/s, in/s)
   */
  public convertVelocityFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // m/s
      case 'MMGS':
        return value * 1000; // m/s -> mm/s
      case 'IPS':
        return value * 39.3701; // m/s -> in/s
      case 'CMGS':
        return value * 100; // m/s -> cm/s
      default:
        return value;
    }
  }

  public convertVelocityToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // m/s
      case 'MMGS':
        return value / 1000; // mm/s -> m/s
      case 'IPS':
        return value / 39.3701; // in/s -> m/s
      case 'CMGS':
        return value / 100; // cm/s -> m/s
      default:
        return value;
    }
  }

  /**
   * İvme dönüşümleri (m/s² -> mm/s², in/s²)
   */
  public convertAccelerationFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // m/s²
      case 'MMGS':
        return value * 1000; // m/s² -> mm/s²
      case 'IPS':
        return value * 39.3701; // m/s² -> in/s²
      case 'CMGS':
        return value * 100; // m/s² -> cm/s²
      default:
        return value;
    }
  }

  public convertAccelerationToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // m/s²
      case 'MMGS':
        return value / 1000; // mm/s² -> m/s²
      case 'IPS':
        return value / 39.3701; // in/s² -> m/s²
      case 'CMGS':
        return value / 100; // cm/s² -> m/s²
      default:
        return value;
    }
  }

  /**
   * Kuvvet dönüşümleri (N -> mN, lbf)
   * F = ma, bu yüzden kuvvet = kütle × ivme
   */
  public convertForceFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // N (Newton)
      case 'MMGS':
        return value * 1000; // N -> mN (milliNewton)
      case 'IPS':
        return value * 0.224809; // N -> lbf (pound-force)
      case 'CMGS':
        return value * 100000; // N -> dyn (dyne): 1 N = 10^5 dyn
      default:
        return value;
    }
  }

  public convertForceToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // N
      case 'MMGS':
        return value / 1000; // mN -> N
      case 'IPS':
        return value / 0.224809; // lbf -> N
      case 'CMGS':
        return value / 100000; // dyn -> N: 1 dyn = 10^-5 N
      default:
        return value;
    }
  }

  /**
   * Basınç dönüşümleri (Pa -> Pa, psi)
   */
  public convertPressureFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // Pa (Pascal)
      case 'MMGS':
        return value; // Pa (Pascal) - MMGS'de de Pa kullanılıyor
      case 'IPS':
        return value * 0.000145038; // Pa -> psi
      case 'CMGS':
        return value * 10; // Pa -> Ba (Barye): 1 Pa = 10 Ba (1 Ba = 1 dyn/cm² = 0.1 Pa)
      default:
        return value;
    }
  }

  public convertPressureToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // Pa
      case 'MMGS':
        return value; // Pa - MMGS'de de Pa kullanılıyor
      case 'IPS':
        return value / 0.000145038; // psi -> Pa
      case 'CMGS':
        return value / 10; // Ba -> Pa: 1 Ba = 0.1 Pa, so 1 Pa = 10 Ba
      default:
        return value;
    }
  }

  /**
   * Enerji dönüşümleri (J -> mJ, ft-lbf)
   */
  public convertEnergyFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // J (Joule)
      case 'MMGS':
        return value * 1000; // J -> mJ
      case 'IPS':
        return value * 0.737562; // J -> ft-lbf
      case 'CMGS':
        return value * 10000000; // J -> erg: 1 J = 10^7 erg
      default:
        return value;
    }
  }

  public convertEnergyToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // J
      case 'MMGS':
        return value / 1000; // mJ -> J
      case 'IPS':
        return value / 0.737562; // ft-lbf -> J
      case 'CMGS':
        return value / 10000000; // erg -> J: 1 erg = 10^-7 J
      default:
        return value;
    }
  }

  /**
   * Güç dönüşümleri (W -> mW, ft-lbf/s)
   */
  public convertPowerFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // W (Watt)
      case 'MMGS':
        return value * 1000; // W -> mW
      case 'IPS':
        return value * 0.737562; // W -> ft-lbf/s
      case 'CMGS':
        return value * 10000000; // W -> erg/s: 1 W = 10^7 erg/s
      default:
        return value;
    }
  }

  public convertPowerToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // W
      case 'MMGS':
        return value / 1000; // mW -> W
      case 'IPS':
        return value / 0.737562; // ft-lbf/s -> W
      case 'CMGS':
        return value / 10000000; // erg/s -> W: 1 erg/s = 10^-7 W
      default:
        return value;
    }
  }

  public convertAreaFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // m²
      case 'MMGS':
        return value * 1000000; // mm²
      case 'IPS':
        return value * 1550.0031; // in²
      case 'CMGS':
        return value * 10000; // m² -> cm²
      default:
        return value;
    }
  }

  public convertAreaToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // m²
      case 'MMGS':
        return value / 1000000; // mm² -> m²
      case 'IPS':
        return value / 1550.0031; // in² -> m²
      case 'CMGS':
        return value / 10000; // cm² -> m²
      default:
        return value;
    }
  }

  public convertDensityFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // kg/m³
      case 'MMGS':
        return value * 0.001; // g/mm³
      case 'IPS':
        return value * 0.000036127; // lb/in³
      case 'CMGS':
        return value * 0.001; // kg/m³ -> g/cm³: 1 kg/m³ = 0.001 g/cm³
      default:
        return value;
    }
  }

  public convertDensityToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // kg/m³
      case 'MMGS':
        return value / 0.001; // g/mm³ -> kg/m³
      case 'IPS':
        return value / 0.000036127; // lb/in³ -> kg/m³
      case 'CMGS':
        return value / 0.001; // g/cm³ -> kg/m³: 1 g/cm³ = 1000 kg/m³
      default:
        return value;
    }
  }

  public convertAngularVelocityFromMKS(value: number, targetSystem: UnitSystem): number {
    // Angular velocity is dimensionless, no conversion needed
    return value; // rad/s
  }

  public convertAngularVelocityToMKS(value: number, sourceSystem: UnitSystem): number {
    // Angular velocity is dimensionless, no conversion needed
    return value; // rad/s
  }

  public convertMomentOfInertiaFromMKS(value: number, targetSystem: UnitSystem): number {
    switch (targetSystem) {
      case 'MKS':
        return value; // kg·m²
      case 'MMGS':
        return value * 1000000; // g·mm²
      case 'IPS':
        return value * 3417.17186; // lb·in²
      case 'CMGS':
        return value * 10000000; // kg·m² -> g·cm²: 1 kg·m² = 1 kg × (100 cm)² = 10000 kg·cm² = 10000000 g·cm²
      default:
        return value;
    }
  }

  public convertMomentOfInertiaToMKS(value: number, sourceSystem: UnitSystem): number {
    switch (sourceSystem) {
      case 'MKS':
        return value; // kg·m²
      case 'MMGS':
        return value / 1000000; // g·mm² -> kg·m²
      case 'IPS':
        return value / 3417.17186; // lb·in² -> kg·m²
      case 'CMGS':
        return value / 10000000; // g·cm² -> kg·m²: 1 g·cm² = 10^-7 kg·m²
      default:
        return value;
    }
  }

  /**
   * Genel dönüşüm yardımcı fonksiyonları
   */
  
  // Parametre değerlerini mevcut birim sistemine dönüştür
  public convertParameterValue(value: number, parameterType: 'length' | 'mass' | 'time' | 'velocity' | 'acceleration' | 'force' | 'pressure' | 'energy' | 'power'): number {
    const currentSystem = this.getCurrentUnitSystem();
    
    switch (parameterType) {
      case 'length':
        return this.convertLengthFromMKS(value, currentSystem);
      case 'mass':
        return this.convertMassFromMKS(value, currentSystem);
      case 'time':
        return this.convertTime(value, 'MKS', currentSystem);
      case 'velocity':
        return this.convertVelocityFromMKS(value, currentSystem);
      case 'acceleration':
        return this.convertAccelerationFromMKS(value, currentSystem);
      case 'force':
        return this.convertForceFromMKS(value, currentSystem);
      case 'pressure':
        return this.convertPressureFromMKS(value, currentSystem);
      case 'energy':
        return this.convertEnergyFromMKS(value, currentSystem);
      case 'power':
        return this.convertPowerFromMKS(value, currentSystem);
      default:
        return value;
    }
  }

  // Kullanıcı girişini MKS'ye dönüştür
  public convertUserInputToMKS(value: number, parameterType: 'length' | 'mass' | 'time' | 'velocity' | 'acceleration' | 'force' | 'pressure' | 'energy' | 'power'): number {
    const currentSystem = this.getCurrentUnitSystem();
    
    switch (parameterType) {
      case 'length':
        return this.convertLengthToMKS(value, currentSystem);
      case 'mass':
        return this.convertMassToMKS(value, currentSystem);
      case 'time':
        return this.convertTime(value, currentSystem, 'MKS');
      case 'velocity':
        return this.convertVelocityToMKS(value, currentSystem);
      case 'acceleration':
        return this.convertAccelerationToMKS(value, currentSystem);
      case 'force':
        return this.convertForceToMKS(value, currentSystem);
      case 'pressure':
        return this.convertPressureToMKS(value, currentSystem);
      case 'energy':
        return this.convertEnergyToMKS(value, currentSystem);
      case 'power':
        return this.convertPowerToMKS(value, currentSystem);
      default:
        return value;
    }
  }
}
