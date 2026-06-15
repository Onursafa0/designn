import { Injectable } from '@angular/core';

export interface MotorData {
  uretici: string;
  tanimlama: string;
  cap_mm: number;
  uzunluk_mm: number;
  gecikme_s: string;
  toplamAgirlik_g: number;
  yakitAgirligi_g: number;
  kaynakDosya: string;
  itkiEgrisi?: { zaman_s: number; itki_N: number }[];
}

@Injectable({
  providedIn: 'root'
})
export class MotorDataService {
  private motors: MotorData[] = [];
  private isLoaded = false;

  constructor() {
    this.loadMotorData();
  }

  private async loadMotorData(): Promise<void> {
    if (this.isLoaded) return;

    try {
      const response = await fetch('./assets/motor-verileri.json');
      const script = await response.text();
      
      this.parseMotorData(script);
      this.isLoaded = true;
    } catch (error) {
      console.error('Motor verileri yüklenirken hata:', error);
    }
  }

  private parseMotorData(script: string): void {
    const lines = script.split('\n');
    let currentMotor: Partial<MotorData> = {};
    let isInThrustCurve = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Motor bilgilerini parse et
      if (line.startsWith('INSERT INTO Motorlar')) {
        const match = line.match(/VALUES \('([^']+)', '([^']+)', ([0-9.]+), ([0-9.]+), '([^']+)', ([0-9.]+), ([0-9.]+), '([^']+)'\)/);
        if (match) {
          // Önceki motoru kaydet
          if (currentMotor.uretici) {
            this.motors.push(currentMotor as MotorData);
          }

          currentMotor = {
            uretici: match[1],
            tanimlama: match[2],
            cap_mm: parseFloat(match[3]),
            uzunluk_mm: parseFloat(match[4]),
            gecikme_s: match[5],
            toplamAgirlik_g: parseFloat(match[6]),
            yakitAgirligi_g: parseFloat(match[7]),
            kaynakDosya: match[8],
            itkiEgrisi: []
          };
          isInThrustCurve = false;
        }
      }
      // İtki eğrisi verilerini parse et
      else if (line.startsWith('INSERT INTO ItkiEgrisi')) {
        isInThrustCurve = true;
        
        // İtki eğrisi verilerini çıkar
        const thrustData = this.extractThrustData(lines, i);
        if (currentMotor && thrustData.length > 0) {
          currentMotor.itkiEgrisi = thrustData;
        }
      }
      // GO komutu ile motor tamamlandı
      else if (line === 'GO' && currentMotor.uretici) {
        this.motors.push(currentMotor as MotorData);
        currentMotor = {};
        isInThrustCurve = false;
      }
    }

    // Son motoru kaydet
    if (currentMotor.uretici) {
      this.motors.push(currentMotor as MotorData);
    }
  }

  private extractThrustData(lines: string[], startIndex: number): { zaman_s: number; itki_N: number }[] {
    const thrustData: { zaman_s: number; itki_N: number }[] = [];
    
    for (let i = startIndex + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      
      if (line.startsWith('(@CurrentMotorID,')) {
        const match = line.match(/\(@CurrentMotorID, ([0-9.]+), ([0-9.]+)\)/);
        if (match) {
          thrustData.push({
            zaman_s: parseFloat(match[1]),
            itki_N: parseFloat(match[2])
          });
        }
      } else if (line === ');' || line === 'GO') {
        break;
      }
    }
    
    // İtki eğrisini zaman sırasına göre sırala (veri hatası düzeltmesi)
    thrustData.sort((a, b) => a.zaman_s - b.zaman_s);
    
    return thrustData;
  }

  async getMotors(): Promise<MotorData[]> {
    await this.loadMotorData();
    return this.motors;
  }

  async getMotorsByManufacturer(manufacturer: string): Promise<MotorData[]> {
    await this.loadMotorData();
    if (!manufacturer) return this.motors;
    return this.motors.filter(motor => 
      motor.uretici.toLowerCase().includes(manufacturer.toLowerCase())
    );
  }

  async getMotorsByDiameter(diameter: number): Promise<MotorData[]> {
    await this.loadMotorData();
    if (!diameter) return this.motors;
    return this.motors.filter(motor => motor.cap_mm === diameter);
  }

  async searchMotors(manufacturer?: string, diameter?: number, nameSearch?: string): Promise<MotorData[]> {
    await this.loadMotorData();
    let filteredMotors = this.motors;

    if (manufacturer) {
      filteredMotors = filteredMotors.filter(motor => 
        motor.uretici.toLowerCase().includes(manufacturer.toLowerCase())
      );
    }

    if (diameter) {
      filteredMotors = filteredMotors.filter(motor => motor.cap_mm === diameter);
    }

    if (nameSearch) {
      const searchTerm = nameSearch.toLowerCase();
      filteredMotors = filteredMotors.filter(motor => {
        // Üretici ve tanımlama alanlarında kısmi eşleşme ara
        const fullName = `${motor.uretici} ${motor.tanimlama}`.toLowerCase();
        return fullName.includes(searchTerm) || 
               motor.uretici.toLowerCase().includes(searchTerm) ||
               motor.tanimlama.toLowerCase().includes(searchTerm);
      });
    }

    // Benzersiz motorları döndür (uretici + tanimlama kombinasyonuna göre)
    const uniqueMotors = new Map<string, MotorData>();
    filteredMotors.forEach(motor => {
      const key = `${motor.uretici}-${motor.tanimlama}`;
      if (!uniqueMotors.has(key)) {
        uniqueMotors.set(key, motor);
      }
    });

    return Array.from(uniqueMotors.values());
  }

  async getManufacturers(): Promise<string[]> {
    await this.loadMotorData();
    const manufacturers = [...new Set(this.motors.map(motor => motor.uretici))];
    return manufacturers.sort();
  }

  async getMotorById(uretici: string, tanimlama: string): Promise<MotorData | undefined> {
    await this.loadMotorData();
    return this.motors.find(motor => 
      motor.uretici === uretici && motor.tanimlama === tanimlama
    );
  }

  // İtki eğrisinden ortalama itki hesapla
  calculateAverageThrust(itkiEgrisi: { zaman_s: number; itki_N: number }[]): number {
    if (!itkiEgrisi || itkiEgrisi.length === 0) return 0;
    
    const totalImpulse = itkiEgrisi.reduce((sum, point) => sum + point.itki_N, 0);
    const burnTime = itkiEgrisi[itkiEgrisi.length - 1].zaman_s;
    
    return totalImpulse / burnTime;
  }

  // İtki eğrisinden maksimum itki hesapla
  calculateMaxThrust(itkiEgrisi: { zaman_s: number; itki_N: number }[]): number {
    if (!itkiEgrisi || itkiEgrisi.length === 0) return 0;
    
    return Math.max(...itkiEgrisi.map(point => point.itki_N));
  }

  // Toplam itki hesapla
  calculateTotalImpulse(itkiEgrisi: { zaman_s: number; itki_N: number }[]): number {
    if (!itkiEgrisi || itkiEgrisi.length === 0) return 0;
    
    let totalImpulse = 0;
    for (let i = 1; i < itkiEgrisi.length; i++) {
      const timeDiff = itkiEgrisi[i].zaman_s - itkiEgrisi[i-1].zaman_s;
      const avgThrust = (itkiEgrisi[i].itki_N + itkiEgrisi[i-1].itki_N) / 2;
      totalImpulse += avgThrust * timeDiff;
    }
    
    return totalImpulse;
  }

  // Yanma süresi hesapla
  calculateBurnTime(itkiEgrisi: { zaman_s: number; itki_N: number }[]): number {
    if (!itkiEgrisi || itkiEgrisi.length === 0) return 0;
    
    return itkiEgrisi[itkiEgrisi.length - 1].zaman_s;
  }
}
