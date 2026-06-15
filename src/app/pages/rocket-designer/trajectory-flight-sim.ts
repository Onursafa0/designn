/**
 * 2D trajectory RK4 simulation — MATLAB reference (DATCOM drag, Barrowman CP, 7-state ODE).
 * All numeric inputs come from the rocket designer drawing + launch conditions.
 */

export interface TrajectoryLaunchConditions {
    altitudeGround: number;
    latitudeDeg: number;
    windSpeedAvg: number;
    windSigma: number;
    turbIntensityPct: number;
    windDirDeg: number;
    railLengthCm: number;
    railAngleDeg: number;
}

export interface TrajectoryRocketGeom {
    D: number;
    L_total: number;
    A_ref: number;
    rail_L: number;
    D_motor: number;
    Isp: number;
    nose: { L: number; tip: string; n_custom: number };
    fins: {
        n: number;
        s: number;
        cr: number;
        ct: number;
        sweep_L: number;
        t: number;
        x_root_le: number;
    };
    cg_empty_pos: number;
    x_motor_cg: number;
    cg_full_target: number;
}

export interface TrajectoryRunInput {
    launch: TrajectoryLaunchConditions;
    rocket: TrajectoryRocketGeom;
    m_empty_kg: number;
    m_motor_total_kg: number;
    m_fuel_kg: number;
    motorT: number[];
    motorF: number[];
    Iy0: number;
    /** Seeded RNG for turbulence (MATLAB rng(42)) */
    rngSeed?: number;
}

export interface TrajectorySimResult {
    t: number[];
    x: number[];
    y: number[];
    Vx: number[];
    Vy: number[];
    theta: number[];
    omega: number[];
    Mach: number[];
    alphaDeg: number[];
    caliber: number[];
    windX: number[];
    Thrust: number[];
    Drag: number[];
    Mass: number[];
    cdSkin: number[];
    cdNose: number[];
    cdFins: number[];
    cdBase: number[];
    cdTotal: number[];
    railExitVelocity: number;
    maxMach: number;
    apogee: number;
    apogeeMSL: number;
    maxVelocity: number;
    maxAlphaDeg: number;
    launchAltitudeM: number;
    launchG: number;
    burnTimeEnd: number;
    isp: number;
    totalImpulseNs: number;
    Iy0: number;
    cgT0: number;
    cgBurnout: number;
    stabilityT0: number;
    stabilityAvgBurn: number | null;
    stabilityAvgFlight: number | null;
    cdSubsonicAvg: number | null;
    cdTransonicMax: number | null;
    burnoutCaliber: number | null;
    finalMassKg: number;
    railSeparation: {
        t: number;
        v: number;
        thetaDeg: number;
        alphaDeg: number;
        caliber: number;
    } | null;
}

function wrapToPi(x: number): number {
    while (x > Math.PI) x -= 2 * Math.PI;
    while (x < -Math.PI) x += 2 * Math.PI;
    return x;
}

function linearInterp(time: number, mt: number[], mf: number[]): number {
    if (mt.length === 0) return 0;
    if (time <= mt[0]) return mf[0];
    if (time >= mt[mt.length - 1]) return mf[mf.length - 1];
    let i = 0;
    while (i < mt.length - 1 && mt[i + 1] < time) i++;
    const t0 = mt[i];
    const t1 = mt[i + 1];
    const f = (time - t0) / (t1 - t0);
    return mf[i] + f * (mf[i + 1] - mf[i]);
}

function trapz(x: number[], y: number[]): number {
    let s = 0;
    for (let i = 1; i < x.length; i++) {
        s += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]);
    }
    return s;
}

function haackXcpNoseBarrowman(Lnose: number, Rbody: number): number {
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
        trapNum += 0.5 * (x_h[i] * dydx[i] + x_h[i + 1] * dydx[i + 1]) * dx;
        trapDen += 0.5 * (dydx[i] + dydx[i + 1]) * dx;
    }
    let Xcp = trapNum / (trapDen + 1e-12);
    if (!isFinite(Xcp) || Xcp <= 0 || Xcp >= Lnose) Xcp = 0.42 * Lnose;
    return Xcp;
}

function createSeededGaussianStream(seed: number): { nextRandn: () => number } {
    let s = seed >>> 0;
    const next = (): number => {
        s += 0x6d2b79f5;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
        nextRandn: () => {
            const u1 = Math.max(next(), 1e-12);
            const u2 = next();
            return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        }
    };
}

interface TrajectoryEnv {
    altitude_gnd: number;
    v_wind: [number, number];
    wind_gradient: number;
    lapse_rate: number;
    R: number;
    gamma: number;
}

function rocketOde(
    t: number,
    s: number[],
    getT: (q: number) => number,
    mfTot: number,
    mmTot: number,
    meRok: number,
    rocket: TrajectoryRocketGeom,
    env: TrajectoryEnv,
    Iy0: number,
    g: number
): { dstatedt: number[]; extra: [number, number, number]; M: number; T: number; D: number; mTotal: number } {
    const xPos = s[0];
    const zPos = s[1];
    const vx = s[2];
    const vz = s[3];
    const theta = s[4];
    const omega = s[5];

    const altAbs = Math.max(0, zPos + env.altitude_gnd);
    const altAgl = Math.max(0, zPos);
    let Tloc = 288.15 - env.lapse_rate * altAbs;
    Tloc = Math.max(Tloc, 216.65);
    const rho =
        (101325 * Math.pow(Tloc / 288.15, g / (env.lapse_rate * env.R))) / (env.R * Tloc);
    const aSound = Math.sqrt(env.gamma * env.R * Tloc);
    const mu = (1.458e-6 * Math.pow(Tloc, 1.5)) / (Tloc + 110.4);

    const vwX = env.v_wind[0] + altAgl * env.wind_gradient;
    const vwZ = env.v_wind[1];
    const vxRel = vx - vwX;
    const vzRel = vz - vwZ;
    const vMag = Math.sqrt(vxRel * vxRel + vzRel * vzRel) + 1e-6;
    const M = vMag / aSound;
    const Re = (rho * vMag * rocket.L_total) / (mu + 1e-15);

    const Rbody = rocket.D / 2;
    const Lnose = rocket.nose.L;
    const finenessNose = Lnose / rocket.D;
    const finenessBody = rocket.L_total / rocket.D;
    const tip = rocket.nose.tip;
    const nPow = rocket.nose.n_custom;

    let S_wet_nose = 0;
    let K_drag = 1;
    if (tip === 'conic') {
        S_wet_nose = Math.PI * Rbody * Math.sqrt(Rbody * Rbody + Lnose * Lnose);
        K_drag = 1;
    } else if (tip === 'ogive') {
        S_wet_nose =
            2 *
            Math.PI *
            (Rbody * Rbody + Lnose * Lnose) *
            (Lnose / Math.sqrt(Rbody * Rbody + Lnose * Lnose) -
                (Rbody / Lnose) * Math.asin(Lnose / Math.sqrt(Rbody * Rbody + Lnose * Lnose)));
        K_drag = 0.82;
    } else if (tip === 'parabolic') {
        S_wet_nose =
            ((2 * Math.PI * Rbody) / (3 * Lnose * Lnose)) *
            (Math.pow(Rbody * Rbody + Lnose * Lnose, 1.5) - Math.pow(Rbody, 3));
        K_drag = 0.88;
    } else if (tip === 'haack') {
        S_wet_nose = Math.PI * Rbody * Lnose;
        K_drag = 0.75;
    } else if (tip === 'custom') {
        const dx = Lnose / 100;
        let acc = 0;
        for (let ix = 0; ix < 100; ix++) {
            const xv = ix * dx;
            const xv1 = (ix + 1) * dx;
            const yv = Rbody * Math.pow(xv / Lnose, nPow);
            const yv1 = Rbody * Math.pow(xv1 / Lnose, nPow);
            const dy = yv1 - yv;
            const ds = Math.sqrt(dx * dx + dy * dy);
            acc += 2 * Math.PI * yv * ds;
        }
        S_wet_nose = acc;
        K_drag = 0.8 + (nPow - 0.5) * 0.4;
    } else {
        S_wet_nose = Math.PI * Rbody * Math.sqrt(Rbody * Rbody + Lnose * Lnose);
        K_drag = 1;
    }

    const S_wet_body = Math.PI * rocket.D * (rocket.L_total - Lnose) + S_wet_nose;
    const Cf =
        (Re > 1000 ? 1 : 0) * (0.074 / Math.pow(Re, 0.2)) * Math.pow(1 + 0.12 * M * M, -0.5) +
        (Re <= 1000 ? 1 : 0) * (1.328 / Math.sqrt(Re + 1));
    const CD_skin = Cf * (1 + 1.5 / Math.pow(finenessBody, 1.5)) * (S_wet_body / rocket.A_ref);

    const thetaHalf = Math.atan(Rbody / Lnose);
    let CD_nose_peak: number;
    if (tip === 'conic') {
        CD_nose_peak = (2.1 * Math.pow(Math.sin(thetaHalf), 2) + 0.5) * K_drag;
    } else {
        CD_nose_peak = (0.214 / Math.sqrt(finenessNose)) * K_drag;
    }

    let CD_nose: number;
    if (M <= 0.8) {
        CD_nose = 0.012 * Math.pow(finenessNose, -0.5) * K_drag;
    } else if (M <= 1.2) {
        const tFrac = (M - 0.8) / 0.4;
        CD_nose = CD_nose_peak * Math.pow(Math.sin((Math.PI / 2) * tFrac), 2);
    } else {
        const gammaAir = 1.4;
        const CD_sup =
            2.0 * Math.pow(Math.sin(thetaHalf), 2) * K_drag +
            (4.0 * Math.pow(Math.sin(thetaHalf), 2) * K_drag) / (gammaAir * M * M) +
            0.5 / (M * M);
        const blend = Math.min((M - 1.2) / 0.5, 1);
        CD_nose = (1 - blend) * CD_nose_peak + blend * CD_sup;
    }

    const f = rocket.fins;
    const S_fin_single = ((f.cr + f.ct) / 2) * f.s;
    const K_wb = 1 + rocket.D / (2 * f.s + rocket.D + 1e-12);
    const crSafe = Math.max(f.cr, 1e-9);
    const tCR = f.t / crSafe;

    let CD_fins_skin = 0;
    let CD_fins_wave = 0;
    if (f.n > 0) {
        CD_fins_skin =
            K_wb * Cf * (1 + 2 * tCR) * ((2 * S_fin_single * f.n) / rocket.A_ref);
        if (M < 0.8) {
            CD_fins_wave = 0;
        } else if (M <= 1.05) {
            const tfFin = (M - 0.8) / 0.25;
            const CD_wavePk = 4 * tCR * tCR * ((2 * S_fin_single * f.n) / rocket.A_ref);
            CD_fins_wave = CD_wavePk * Math.pow(Math.sin((Math.PI / 2) * tfFin), 2);
        } else if (M <= 1.2) {
            const CD_wavePk = 4 * tCR * tCR * ((2 * S_fin_single * f.n) / rocket.A_ref);
            const betaFin = Math.sqrt(Math.max(M * M - 1, 0.01));
            const CD_waveSup = (4 * tCR * tCR / betaFin) * ((2 * S_fin_single * f.n) / rocket.A_ref);
            const blFin = (M - 1.05) / 0.15;
            CD_fins_wave = (1 - blFin) * CD_wavePk + blFin * CD_waveSup;
        } else {
            const betaFin = Math.sqrt(M * M - 1);
            CD_fins_wave = (4 * tCR * tCR / betaFin) * ((2 * S_fin_single * f.n) / rocket.A_ref);
        }
    }
    const CD_fins = CD_fins_skin + CD_fins_wave;

    const A_base_l = rocket.A_ref;
    const A_motor_l = (Math.PI / 4) * rocket.D_motor * rocket.D_motor;
    const eta_jet_l = Math.min(A_motor_l / A_base_l, 1);
    const Tnow = getT(t);
    let CD_base: number;
    if (Tnow > 0) {
        CD_base = (0.12 + 0.13 * M * M) * (1 - eta_jet_l) + 0.02 * eta_jet_l;
    } else if (M < 1) {
        CD_base = 0.12 + 0.13 * M * M;
    } else {
        CD_base = 0.25 / M;
    }

    const Cd_total = CD_skin + CD_nose + CD_fins + CD_base;

    const CN_nose = 2;
    let Xcp_nose = 0.5 * Lnose;
    if (tip === 'conic') Xcp_nose = Lnose / 3;
    else if (tip === 'ogive') Xcp_nose = 0.466 * Lnose;
    else if (tip === 'parabolic') Xcp_nose = 0.5 * Lnose;
    else if (tip === 'haack') Xcp_nose = haackXcpNoseBarrowman(Lnose, Rbody);
    else if (tip === 'custom') Xcp_nose = (Lnose * nPow) / (2 * nPow + 1);

    const sExp = f.s;
    const cr = f.cr;
    const ct = f.ct;
    const sw = f.sweep_L;
    const cAvg = (cr + ct) / 2;
    const AR_eff = cAvg > 1e-9 ? (2 * sExp) / cAvg : 0;
    const K_fb = 1 + Rbody / (sExp + Rbody + 1e-12);
    let CN_fins =
        f.n > 0
            ? (K_fb * (4 * f.n * Math.pow(sExp / rocket.D, 2))) / (1 + Math.sqrt(1 + Math.pow(AR_eff / 2, 2)))
            : 0;
    const chordSum = Math.max(cr + ct, 1e-9);
    const delta_fin =
        f.n > 0
            ? (sw * (cr + 2 * ct)) / (3 * chordSum) + (1 / 6) * (chordSum - (cr * ct) / chordSum)
            : 0;
    const Xcp_fins = f.x_root_le + delta_fin;
    let CNa_total = CN_nose + CN_fins;
    let cp = CNa_total > 1e-9 ? (CN_nose * Xcp_nose + CN_fins * Xcp_fins) / CNa_total : Xcp_nose;

    if (M > 1.05) {
        const beta = Math.sqrt(M * M - 1);
        CNa_total = CNa_total / beta;
    } else if (M > 0.85) {
        const tPg = (M - 0.85) / 0.2;
        const betaEff = 1 + tPg * (Math.sqrt(Math.max(M * M - 1, 0.01)) - 1);
        CNa_total = CNa_total / betaEff;
    }

    const mMotorDry = mmTot - mfTot;
    const mBurned = Math.min(s[6], mfTot);
    const mP = Math.max(0, mfTot - mBurned);
    let xFuelCg = rocket.x_motor_cg;
    if (mfTot > 1e-9) {
        xFuelCg =
            (rocket.cg_full_target * (meRok + mMotorDry + mfTot) -
                meRok * rocket.cg_empty_pos -
                mMotorDry * rocket.x_motor_cg) /
            mfTot;
    }
    const mTotal = meRok + mMotorDry + mP;
    const cg =
        mTotal > 1e-9
            ? (meRok * rocket.cg_empty_pos + mMotorDry * rocket.x_motor_cg + mP * xFuelCg) / mTotal
            : rocket.cg_empty_pos;

    const Iy = Iy0 * (mTotal / (meRok + mmTot + 1e-12));

    const vThresh = 15;
    let alpha: number;
    if (vMag < vThresh) {
        const blend = Math.pow(vMag / vThresh, 2);
        const gammaFp = Math.atan2(vzRel, vxRel);
        alpha = blend * wrapToPi(theta - gammaFp);
        alpha = Math.max(Math.min(alpha, (20 * Math.PI) / 180), (-20 * Math.PI) / 180);
    } else {
        const gammaFp = Math.atan2(vzRel, vxRel);
        alpha = wrapToPi(theta - gammaFp);
        alpha = Math.max(Math.min(alpha, (30 * Math.PI) / 180), (-30 * Math.PI) / 180);
    }

    const Q = 0.5 * rho * vMag * vMag * rocket.A_ref;
    const Lift = Q * CNa_total * alpha;
    const Drag = Q * Cd_total;
    const T = getT(t);

    const M_restoring = -Lift * (cp - cg);
    const arm = (cp - cg) / rocket.D;
    const C_mq = -2 * CNa_total * arm * arm;
    const M_damping = 0.5 * rho * vMag * rocket.A_ref * rocket.D * rocket.D * C_mq * omega;

    const distRail = Math.sqrt(xPos * xPos + zPos * zPos);
    let ax: number;
    let az: number;
    let dtheta: number;
    let domega: number;
    if (distRail < rocket.rail_L) {
        ax = (T * Math.cos(theta)) / mTotal;
        az = (T * Math.sin(theta) - mTotal * g) / mTotal;
        dtheta = 0;
        domega = 0;
    } else {
        ax =
            (T * Math.cos(theta) - Drag * Math.cos(theta - alpha) - Lift * Math.sin(theta - alpha)) /
            mTotal;
        az =
            (T * Math.sin(theta) -
                Drag * Math.sin(theta - alpha) +
                Lift * Math.cos(theta - alpha) -
                mTotal * g) /
            mTotal;
        dtheta = omega;
        domega = (M_restoring + M_damping) / (Iy + 1e-9);
    }

    const caliber = (cp - cg) / rocket.D;
    const dmBurnedDt = getT(t) / (rocket.Isp * g);
    const dstatedt = [vx, vz, ax, az, dtheta, domega, dmBurnedDt];
    const extra: [number, number, number] = [M, (alpha * 180) / Math.PI, caliber];
    return { dstatedt, extra, M, T, D: Drag, mTotal };
}

/** Post-process CD components at each time step (MATLAB section 8 loop) */
export function computeCdComponentsSeries(
    rocket: TrajectoryRocketGeom,
    envLapse: number,
    envR: number,
    envGamma: number,
    altitudeGnd: number,
    g: number,
    t: number[],
    yAgl: number[],
    Mach: number[],
    getT: (q: number) => number
): { cdSkin: number[]; cdNose: number[]; cdFins: number[]; cdBase: number[] } {
    const n = t.length;
    const cdSkin = new Array(n).fill(0);
    const cdNose = new Array(n).fill(0);
    const cdFins = new Array(n).fill(0);
    const cdBase = new Array(n).fill(0);

    const L_np = rocket.nose.L;
    const R_b = rocket.D / 2;
    const fn_n = L_np / rocket.D;
    const fn_b = rocket.L_total / rocket.D;
    const tip = rocket.nose.tip;

    for (let ii = 0; ii < n; ii++) {
        const Mii = Mach[ii];
        const alt_ii = Math.max(0, yAgl[ii] + altitudeGnd);
        const T_ii = Math.max(216.65, 288.15 - envLapse * alt_ii);
        const rho_ii =
            (101325 * Math.pow(T_ii / 288.15, g / (envLapse * envR))) / (envR * T_ii);
        const mu_ii = (1.458e-6 * Math.pow(T_ii, 1.5)) / (T_ii + 110.4);
        const a_ii = Math.sqrt(envGamma * envR * T_ii);
        const Re_ii = (rho_ii * Mii * a_ii * rocket.L_total) / (mu_ii + 1e-12);

        let S_wn = 0;
        let Kd = 0.82;
        if (tip === 'conic') {
            S_wn = Math.PI * R_b * Math.sqrt(R_b * R_b + L_np * L_np);
            Kd = 1;
        } else if (tip === 'haack') {
            S_wn = Math.PI * R_b * L_np;
            Kd = 0.75;
        } else if (tip === 'parabolic') {
            S_wn =
                ((2 * Math.PI * R_b) / (3 * L_np * L_np)) *
                (Math.pow(R_b * R_b + L_np * L_np, 1.5) - Math.pow(R_b, 3));
            Kd = 0.88;
        } else {
            S_wn =
                2 *
                Math.PI *
                (R_b * R_b + L_np * L_np) *
                (L_np / Math.sqrt(R_b * R_b + L_np * L_np) -
                    (R_b / L_np) * Math.asin(L_np / Math.sqrt(R_b * R_b + L_np * L_np)));
            Kd = 0.82;
        }
        const S_wb = Math.PI * rocket.D * (rocket.L_total - L_np) + S_wn;

        const Cf_ii =
            (Re_ii > 1000 ? 1 : 0) * (0.074 / Math.pow(Re_ii, 0.2)) * Math.pow(1 + 0.12 * Mii * Mii, -0.5) +
            (Re_ii <= 1000 ? 1 : 0) * (1.328 / Math.sqrt(Re_ii + 1));
        cdSkin[ii] = Cf_ii * (1 + 1.5 / Math.pow(fn_b, 1.5)) * (S_wb / rocket.A_ref);
        const pk_ii = (0.214 / Math.sqrt(fn_n)) * Kd;
        if (Mii <= 0.8) {
            cdNose[ii] = 0.012 * Math.pow(fn_n, -0.5) * Kd;
        } else if (Mii <= 1.2) {
            const tf = (Mii - 0.8) / 0.4;
            cdNose[ii] = pk_ii * Math.pow(Math.sin((Math.PI / 2) * tf), 2);
        } else {
            const th_ii = Math.atan(0.5 / fn_n);
            const sup = 2.1 * Math.pow(Math.sin(th_ii), 2) * Kd + 0.5 / (Mii * Mii);
            const bl = Math.min((Mii - 1.2) / 0.5, 1);
            cdNose[ii] = (1 - bl) * pk_ii + bl * sup;
        }
        const S_fp = ((rocket.fins.cr + rocket.fins.ct) / 2) * rocket.fins.s;
        const K_wp = 1 + rocket.D / (2 * rocket.fins.s + rocket.D);
        cdFins[ii] =
            K_wp *
            Cf_ii *
            (1 + (2 * rocket.fins.t) / Math.max(rocket.fins.cr, 1e-9)) *
            ((2 * S_fp * rocket.fins.n) / rocket.A_ref);
        if (getT(t[ii]) > 0) cdBase[ii] = 0.02;
        else if (Mii < 1) cdBase[ii] = 0.12 + 0.13 * Mii * Mii;
        else cdBase[ii] = 0.25 / Math.max(Mii, 0.01);
    }
    return { cdSkin, cdNose, cdFins, cdBase };
}

export function runTrajectoryRk4Simulation(input: TrajectoryRunInput): TrajectorySimResult | null {
    const { launch: lc, rocket, m_empty_kg: meRok, m_motor_total_kg: mmTot, m_fuel_kg: mfTot, motorT, motorF, Iy0 } =
        input;

    if (motorT.length < 1 || rocket.D <= 0 || rocket.L_total <= 0 || meRok <= 0) {
        return null;
    }

    const latRad = (lc.latitudeDeg * Math.PI) / 180;
    const gLat =
        9.780327 *
        (1 + 0.0053024 * Math.pow(Math.sin(latRad), 2) - 0.0000058 * Math.pow(Math.sin(2 * latRad), 2));
    const g = gLat * (1 - 3.086e-6 * lc.altitudeGround);

    const windDirMath = 270 - lc.windDirDeg;
    const windXMean = lc.windSpeedAvg * Math.cos((windDirMath * Math.PI) / 180);
    const windZMean = 0;
    const launchTheta = ((90 - lc.railAngleDeg) * Math.PI) / 180;

    const totalImpulseNs = trapz(motorT, motorF);
    let isp = rocket.Isp;
    if (mfTot > 1e-9) {
        isp = totalImpulseNs / (mfTot * g);
    }
    isp = Math.max(80, Math.min(isp, 350));
    rocket.Isp = isp;

    const getT = (q: number) => linearInterp(q, motorT, motorF);
    const btEnd = motorT[motorT.length - 1];

    const turbInt = lc.turbIntensityPct / 100;
    const rngStream = createSeededGaussianStream(input.rngSeed ?? 42);
    let windXInst = windXMean;
    const tauWind = 2;

    const envBase: TrajectoryEnv = {
        altitude_gnd: lc.altitudeGround,
        v_wind: [windXMean, windZMean],
        wind_gradient: 0.002,
        lapse_rate: 0.0065,
        R: 287.05,
        gamma: 1.4
    };

    const dt = 0.002;
    const tMax = 120;
    const maxSteps = Math.ceil(tMax / dt) + 2;

    const t: number[] = [];
    const x: number[] = [];
    const y: number[] = [];
    const Vx: number[] = [];
    const Vy: number[] = [];
    const theta: number[] = [];
    const omega: number[] = [];
    const Mach: number[] = [];
    const alphaDeg: number[] = [];
    const caliber: number[] = [];
    const windX: number[] = [];
    const Thrust: number[] = [];
    const Drag: number[] = [];
    const Mass: number[] = [];

    let state = [0, 0, 0, 0, launchTheta, 0, 0];

    const ode = (time: number, st: number[], envInst: TrajectoryEnv) =>
        rocketOde(time, st, getT, mfTot, mmTot, meRok, rocket, envInst, Iy0, g);

    let i = 0;
    while (i < maxSteps) {
        const time = i * dt;
        const sigmaT = turbInt * (lc.windSpeedAvg + 1e-3);
        const noise = sigmaT * rngStream.nextRandn();
        const alphaFilt = dt / (tauWind + dt);
        windXInst = (1 - alphaFilt) * windXInst + alphaFilt * (windXMean + noise);
        windXInst += lc.windSigma * rngStream.nextRandn() * Math.sqrt(dt);

        const envInst: TrajectoryEnv = { ...envBase, v_wind: [windXInst, windZMean] };
        const rec0 = ode(time, state, envInst);

        t.push(time);
        x.push(state[0]);
        y.push(state[1]);
        Vx.push(state[2]);
        Vy.push(state[3]);
        theta.push(state[4]);
        omega.push(state[5]);
        Mach.push(rec0.extra[0]);
        alphaDeg.push(rec0.extra[1]);
        caliber.push(rec0.extra[2]);
        windX.push(windXInst);
        Thrust.push(rec0.T);
        Drag.push(rec0.D);
        Mass.push(rec0.mTotal);

        const k1 = rec0.dstatedt;
        const s2 = state.map((v, j) => v + (dt / 2) * k1[j]);
        const k2 = ode(time + dt / 2, s2, envInst).dstatedt;
        const s3 = state.map((v, j) => v + (dt / 2) * k2[j]);
        const k3 = ode(time + dt / 2, s3, envInst).dstatedt;
        const s4 = state.map((v, j) => v + dt * k3[j]);
        const k4 = ode(time + dt, s4, envInst).dstatedt;

        state = state.map((v, j) => {
            const nv = v + (dt / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]);
            return typeof nv === 'number' && isFinite(nv) ? nv : 0;
        });

        i++;
        if (state[1] < -0.5 && i > 200) break;
    }

    const { cdSkin, cdNose, cdFins, cdBase } = computeCdComponentsSeries(
        rocket,
        envBase.lapse_rate,
        envBase.R,
        envBase.gamma,
        lc.altitudeGround,
        g,
        t,
        y,
        Mach,
        getT
    );
    const cdTotal = cdSkin.map((_, k) => cdSkin[k] + cdNose[k] + cdFins[k] + cdBase[k]);

    const railLen = rocket.rail_L;
    const railIdx = t.findIndex((_, k) => Math.sqrt(x[k] * x[k] + y[k] * y[k]) >= railLen);
    const railExitVelocity =
        railIdx >= 0 ? Math.sqrt(Vx[railIdx] * Vx[railIdx] + Vy[railIdx] * Vy[railIdx]) : 0;

    let maxVelocity = 0;
    let maxAlphaDeg = 0;
    for (let k = 0; k < Vx.length; k++) {
        const v = Math.hypot(Vx[k], Vy[k]);
        if (v > maxVelocity) maxVelocity = v;
        maxAlphaDeg = Math.max(maxAlphaDeg, Math.abs(alphaDeg[k]));
    }

    const apogee = y.length ? Math.max(...y) : 0;
    const maxMach = Mach.length ? Math.max(...Mach) : 0;

    const mDryR = mmTot - mfTot;
    const xFcR =
        mfTot > 1e-9
            ? (rocket.cg_full_target * (meRok + mDryR + mfTot) -
                  meRok * rocket.cg_empty_pos -
                  mDryR * rocket.x_motor_cg) /
              mfTot
            : rocket.x_motor_cg;
    const cgT0 =
        (meRok * rocket.cg_empty_pos + mDryR * rocket.x_motor_cg + mfTot * xFcR) / (meRok + mmTot);
    const cgBurnout =
        (meRok * rocket.cg_empty_pos + mDryR * rocket.x_motor_cg) / (meRok + mDryR);

    const stabilityT0 = caliber[0] ?? 0;
    const tBoIdx = t.findIndex(ti => ti >= btEnd);
    let stabilityAvgBurn: number | null = null;
    if (tBoIdx >= 0) {
        const calPw = caliber.slice(0, tBoIdx + 1).filter(c => c > 0);
        if (calPw.length) stabilityAvgBurn = calPw.reduce((a, b) => a + b, 0) / calPw.length;
    }
    const poz = caliber.filter(c => c > 0);
    const stabilityAvgFlight = poz.length ? poz.reduce((a, b) => a + b, 0) / poz.length : null;

    const subM = Mach.map((m, k) => m > 0.1 && m < 0.8);
    const trM = Mach.map((m, k) => m >= 0.8 && m <= 1.2);
    let cdSubsonicAvg: number | null = null;
    let cdTransonicMax: number | null = null;
    const subVals = cdTotal.filter((_, k) => subM[k]);
    const trVals = cdTotal.filter((_, k) => trM[k]);
    if (subVals.length) cdSubsonicAvg = subVals.reduce((a, b) => a + b, 0) / subVals.length;
    if (trVals.length) cdTransonicMax = Math.max(...trVals);

    const burnoutCaliber = tBoIdx >= 0 ? caliber[tBoIdx] : null;

    let railSeparation: TrajectorySimResult['railSeparation'] = null;
    if (railIdx >= 0) {
        railSeparation = {
            t: t[railIdx],
            v: railExitVelocity,
            thetaDeg: (theta[railIdx] * 180) / Math.PI,
            alphaDeg: alphaDeg[railIdx],
            caliber: caliber[railIdx]
        };
    }

    return {
        t,
        x,
        y,
        Vx,
        Vy,
        theta,
        omega,
        Mach,
        alphaDeg,
        caliber,
        windX,
        Thrust,
        Drag,
        Mass,
        cdSkin,
        cdNose,
        cdFins,
        cdBase,
        cdTotal,
        railExitVelocity,
        maxMach,
        apogee,
        apogeeMSL: apogee + lc.altitudeGround,
        maxVelocity,
        maxAlphaDeg,
        launchAltitudeM: lc.altitudeGround,
        launchG: g,
        burnTimeEnd: btEnd,
        isp,
        totalImpulseNs,
        Iy0,
        cgT0,
        cgBurnout,
        stabilityT0,
        stabilityAvgBurn,
        stabilityAvgFlight,
        cdSubsonicAvg,
        cdTransonicMax,
        burnoutCaliber,
        finalMassKg: meRok + mDryR,
        railSeparation
    };
}
