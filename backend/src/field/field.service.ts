import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { format } from 'date-fns';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyAccess } from '../common/company-access';
import {
  CreatePhotoDto, CreateStimulationDto, UpdatePhotoDto, UpdateStimulationDto,
  CreateProductionDeliveryDto,
  CreateStimulationConcentrationDto, UpdateStimulationConcentrationDto,
  CreateStimulationProductDto, UpdateStimulationProductDto,
} from './dto';

const DEFAULT_STIM_PRODUCTS = ['Ethephon 48%', 'Ethephon 25%', 'Ethephon 5%', 'Outro'];

// Tabela padrão de concentração (Ethephon 10% diluído) usada na primeira vez
// que a empresa abre o cadastro. Depois disso cada empresa edita a sua.
const DEFAULT_STIM_CONCENTRATIONS = [
  { percent: 1.0, doseMl: 13.9, ratio: '9/1' },
  { percent: 1.1, doseMl: 15.4, ratio: '8/1' },
  { percent: 1.3, doseMl: 17.4, ratio: '7/1' },
  { percent: 1.4, doseMl: 19.8, ratio: '6/1' },
  { percent: 1.7, doseMl: 23.2, ratio: '5/1' },
  { percent: 2.0, doseMl: 27.8, ratio: '4/1' },
  { percent: 2.5, doseMl: 34.7, ratio: '3/1' },
  { percent: 3.3, doseMl: 46.3, ratio: '2/1' },
];

const TIMEZONE = 'America/Sao_Paulo';
const DEFAULT_CHECKIN_RADIUS_M = 200;

function getNow() {
  return new Date();
}

function parseInputDate(dateStr: string | Date) {
  if (dateStr instanceof Date) return dateStr;
  // Date-only values are civil dates; never parse them as UTC midnight.
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T12:00:00-03:00`)
    : new Date(dateStr);
}

/**
 * Campos @db.Date voltam do Prisma como meia-noite UTC. Serializar esse
 * instante direto (toISOString) e formatar em America/Sao_Paulo desloca
 * -3h: o dia vira o anterior e a hora vira 21:00. Ao meio-dia de Brasília
 * o dia civil é preservado em qualquer fuso ocidental; a hora exibida vira
 * 12:00, mas date-only não tem hora real — occurrências de chuva, entregas
 * e estimulações mostram o dia certo.
 */
function civilDateToIso(v: Date) {
  return new Date(
    Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate(), 15),
  ).toISOString();
}

/**
 * Instante a exibir de um registro de sangria. `recorded_at` com hora real é a
 * fonte verdadeira. Mas a migração 20260923120000 gravou `recorded_at` como
 * meia-noite UTC do dia civil — formatação em America/Sao_Paulo desloca -3h e o
 * dia aparece como o anterior, às 21:00. Esses registros têm `date` correto,
 * então quando o instante bate em meia-noite UTC o dia civil manda.
 */
function tappingInstant(t: { date: Date; recordedAt?: Date | null }) {
  const r = t.recordedAt;
  if (!r) return civilDateToIso(t.date);
  const isMidnightUtc =
    r.getUTCHours() === 0 && r.getUTCMinutes() === 0 && r.getUTCSeconds() === 0 && r.getUTCMilliseconds() === 0;
  return isMidnightUtc ? civilDateToIso(t.date) : r.toISOString();
}

function occurrenceSummary(type: string, severity: string, status: string) {
  if (type !== 'clima') return `${type} · ${severity} · ${status}`;
  const intensity: Record<string, string> = {
    baixa: 'baixa (menos de 15 mm)',
    media: 'média (15 a 49,9 mm)',
    alta: 'alta (50 mm ou mais)',
  };
  const state: Record<string, string> = {
    aberta: 'em aberto',
    em_andamento: 'em andamento',
    resolvida: 'resolvida',
    cancelada: 'cancelada',
  };
  return `Chuva · Intensidade ${intensity[severity] ?? severity} · ${state[status] ?? status}`;
}

function wasEnteredAfter(date: Date, enteredAt: Date) {
  const operationalDate = date.toISOString().slice(0, 10);
  const enteredDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(enteredAt);
  return enteredDate > operationalDate;
}

function tappingEntryAt(record: { recordedAt?: Date | null; createdAt: Date }) {
  const recordedAt = record.recordedAt;
  const legacyMidnight = recordedAt
    && recordedAt.getUTCHours() === 0
    && recordedAt.getUTCMinutes() === 0
    && recordedAt.getUTCSeconds() === 0
    && recordedAt.getUTCMilliseconds() === 0;
  return recordedAt && !legacyMidnight ? recordedAt : record.createdAt;
}

// Distância em metros entre duas coordenadas (fórmula de Haversine).
function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

@Injectable()
export class FieldService {
  constructor(private readonly prisma: PrismaService, private readonly access: CompanyAccess) {}

  // ---------- App de campo ----------
  async fieldMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        mustChangePassword: true,
        roles: { select: { role: true, companyId: true } },
        companyLinks: { where: { active: true }, select: { companyId: true } },
      },
    });
    if (!user) throw new NotFoundException();
    const roleNames = user.roles.map((r) => r.role);
    const isAdmin = roleNames.includes('admin_global');
    const companyIds = isAdmin
      ? (await this.prisma.company.findMany({ where: { isDeleted: false }, select: { id: true } })).map((c) => c.id)
      : Array.from(new Set([
          ...user.roles.map((r) => r.companyId).filter(Boolean) as string[],
          ...user.companyLinks.map((r) => r.companyId).filter(Boolean),
        ]));
    const companies = await this.prisma.company.findMany({
      where: { id: { in: companyIds }, isDeleted: false },
      select: { id: true, name: true, legalName: true },
      orderBy: { name: 'asc' },
    });
    const settingsByCompany = await this.prisma.companySettings.findMany({
      where: { companyId: { in: companyIds } },
      select: { companyId: true, requireGeolocation: true },
    });
    const requireGeolocationByCompany = new Map(settingsByCompany.map((s) => [s.companyId, s.requireGeolocation]));
    const assignments = await this.prisma.farmAssignment.findMany({
      where: { userId, OR: [{ endAt: null }, { endAt: { gte: getNow() } }] },
      include: {
        farm: {
          select: {
            id: true, name: true, companyId: true, timezone: true, city: true, state: true, latitude: true, longitude: true,
            checkinRadiusM: true,
            plots: {
              where: { isDeleted: false },
              select: { id: true, name: true, treeCount: true, tappingSystem: true },
              orderBy: { name: 'asc' },
            },
          },
        },
      },
      orderBy: { startAt: 'desc' },
    });
    const roleStrings = roleNames as string[];
    const primaryRole = roleStrings.includes('consultor')
      ? 'consultor'
      : roleStrings.includes('monitor')
      ? 'monitor'
      : roleStrings.includes('sangrador')
      ? 'sangrador'
      : (roleStrings[0] ?? 'user');
    return {
      user: { id: user.id, email: user.email, fullName: user.fullName, mustChangePassword: user.mustChangePassword },
      roles: roleNames,
      primaryRole,
      isAdmin,
      companies: companies.map((c) => ({
        ...c,
        requireGeolocation: requireGeolocationByCompany.get(c.id) ?? true,
      })),
      assignments: assignments.map((a) => ({
        id: a.id, role: a.role, startAt: a.startAt, endAt: a.endAt,
        farm: a.farm,
      })),
    };
  }

  // Cada chamada renova a presença do aparelho. Reaproveitamos `sync_session`
  // para não criar outra tabela, atualizando a linha do aparelho em vez de
  // gerar uma nova a cada minuto.
  async recordPresence(userId: string, companyId: string, deviceId: string) {
    await this.access.ensureCompany(userId, companyId);
    const existing = await this.prisma.syncSession.findFirst({
      where: { companyId, deviceId, note: 'presença' },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    const data = { userId, startedAt: new Date() };
    return existing
      ? this.prisma.syncSession.update({ where: { id: existing.id }, data })
      : this.prisma.syncSession.create({
          data: { companyId, userId, deviceId, startedAt: data.startedAt, pushed: 0, pulled: 0, conflicts: 0, note: 'presença' },
        });
  }

  // ---------- Sangradores e tabelas (leitura, acessível a qualquer papel de campo) ----------
  async listTappersForFarm(userId: string, companyId: string, farmId: string) {
    await this.access.ensureCompany(userId, companyId);

    // Fonte de verdade: RH (FarmAssignment). Sangrador aparece no app de campo
    // somente se houver vínculo ativo com a fazenda no RH.
    const assignments = await this.prisma.farmAssignment.findMany({
      where: {
        companyId, farmId, role: 'sangrador',
        OR: [{ endAt: null }, { endAt: { gte: new Date() } }],
      },
      select: { userId: true, user: { select: { fullName: true, email: true } } },
    });

    const fromRh = assignments
      .map((a) => ({ id: `rh:${a.userId}`, fullName: (a.user?.fullName || a.user?.email || '').trim(), nickname: null as string | null }))
      .filter((p) => p.fullName);

    // Mantém também sangradores com ficha Tapper e stint ativo, para não
    // perder quem ainda não tem FarmAssignment no RH (compatibilidade).
    const tappers = await this.prisma.tapper.findMany({
      where: {
        companyId, isDeleted: false,
        stints: { some: { farmId, endAt: null } },
      },
      select: { id: true, fullName: true, nickname: true },
    });

    // Mas se o sangrador foi desvinculado no RH (FarmAssignment encerrado) e
    // ainda tem stint ativo, ele NÃO deve aparecer.
    const endedAssignments = await this.prisma.farmAssignment.findMany({
      where: {
        companyId, farmId, role: 'sangrador',
        endAt: { not: null, lt: new Date() },
      },
      select: { user: { select: { fullName: true, email: true } } },
    });
    const removedNames = new Set(
      endedAssignments.map((a) => (a.user?.fullName || a.user?.email || '').trim().toLowerCase()).filter(Boolean),
    );

    const rhNames = new Set(fromRh.map((p) => p.fullName.trim().toLowerCase()));
    const safeTappers = tappers.filter(
      (t) => !rhNames.has(t.fullName.trim().toLowerCase()) && !removedNames.has(t.fullName.trim().toLowerCase()),
    );

    return [...safeTappers, ...fromRh]
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async listTappingTablesForCompany(userId: string, companyId: string) {
    await this.access.ensureCompany(userId, companyId);
    return this.prisma.tappingTable.findMany({
      where: { companyId, isDeleted: false, active: true },
      select: { id: true, name: true, notation: true, frequencyDays: true },
      orderBy: { name: 'asc' },
    });
  }

  async checkin(userId: string, dto: {
    companyId: string; farmId?: string; plotId?: string;
    latitude?: number; longitude?: number; accuracyM?: number;
    taskId?: string; notes?: string; photoUrl?: string;
    // strict = fluxo "check-in ativo" de verdade (gate do app de campo / início
    // de visita do consultor): exige GPS dentro do raio da fazenda + foto da
    // propriedade. Sem strict, mantém o comportamento leve de sempre (usado
    // pra carimbar localização ao concluir uma tarefa da agenda).
    strict?: boolean;
    recordedAt?: string;
  }) {
    if (!dto?.companyId) throw new NotFoundException('companyId obrigatório');
    await this.access.ensureCompany(userId, dto.companyId);

    // Admin pode desligar a exigência de geolocalização (útil pra testar o
    // app fora do local real, sem travar GPS obrigatório nem o raio da
    // fazenda).
    const settings = await this.prisma.companySettings.findUnique({
      where: { companyId: dto.companyId },
      select: { requireGeolocation: true },
    });
    const requireGeolocation = settings?.requireGeolocation ?? true;

    if (dto.strict) {
      if (requireGeolocation && (dto.latitude == null || dto.longitude == null)) {
        throw new BadRequestException('Localização (GPS) é obrigatória para o check-in');
      }
    }

    let farm: { name: string; latitude: number | null; longitude: number | null; checkinRadiusM: number | null } | null = null;
    if (dto.farmId) {
      farm = await this.prisma.farm.findFirst({
        where: { id: dto.farmId, companyId: dto.companyId, isDeleted: false },
        select: { name: true, latitude: true, longitude: true, checkinRadiusM: true },
      });
      if (!farm) throw new BadRequestException('Fazenda inválida');
      if (requireGeolocation && dto.strict && farm.latitude != null && farm.longitude != null && dto.latitude != null && dto.longitude != null) {
        const radius = farm.checkinRadiusM ?? DEFAULT_CHECKIN_RADIUS_M;
        const distance = distanceMeters(dto.latitude, dto.longitude, farm.latitude, farm.longitude);
        if (distance > radius) {
          throw new BadRequestException(
            `Você está a ${Math.round(distance)}m da fazenda ${farm.name} (máximo permitido: ${radius}m). Aproxime-se para fazer o check-in.`,
          );
        }
      }
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true } });
    const who = user?.fullName || user?.email || 'usuário';
    const parts: string[] = [];
    if (dto.latitude != null && dto.longitude != null) {
      parts.push(`Lat ${Number(dto.latitude).toFixed(6)}, Lng ${Number(dto.longitude).toFixed(6)}`);
    }
    if (dto.accuracyM != null) parts.push(`±${Math.round(Number(dto.accuracyM))}m`);
    if (dto.notes) parts.push(dto.notes);

    const now = dto.recordedAt == null ? getNow() : new Date(dto.recordedAt);
    if (!Number.isFinite(now.getTime()) || now.getTime() > Date.now() + 5 * 60_000 ||
        (dto.recordedAt != null && (typeof dto.recordedAt !== 'string' || now.toISOString() !== dto.recordedAt))) {
      throw new BadRequestException('Horário de check-in inválido');
    }
    const occ = await this.prisma.occurrence.create({
      data: {
        companyId: dto.companyId,
        farmId: dto.farmId ?? null,
        plotId: dto.plotId ?? null,
        date: parseInputDate(formatInTimeZone(now, TIMEZONE, 'yyyy-MM-dd')),
        type: 'checkin',
        severity: 'baixa',
        status: 'resolvida',
        title: `Check-in de ${who}`,
        description: parts.join(' · ') || null,
        responsible: who,
        resolvedAt: now,
        createdById: userId,
        updatedById: userId,
      },
    });
    if (dto.photoUrl) {
      await this.prisma.photo.create({
        data: {
          companyId: dto.companyId,
          farmId: dto.farmId ?? null,
          plotId: dto.plotId ?? null,
          takenAt: now,
          url: dto.photoUrl,
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          accuracyM: dto.accuracyM ?? null,
          category: 'checkin',
          author: who,
          createdById: userId,
          updatedById: userId,
        },
      });
    }
    if (dto.taskId) {
      await this.prisma.scheduledTask.updateMany({
        where: { id: dto.taskId, companyId: dto.companyId },
        data: { status: 'concluida', completedAt: now, updatedById: userId, version: { increment: 1 } },
      }).catch(() => undefined);
    }
    return occ;
  }



  // ---------- Stimulations ----------
  async listStimulations(userId: string, companyId: string, opts: { farmId?: string; plotId?: string; from?: string; to?: string } = {}) {
    await this.access.ensureCompany(userId, companyId);
    return this.prisma.stimulation.findMany({
      where: {
        companyId, isDeleted: false,
        ...(opts.farmId ? { farmId: opts.farmId } : {}),
        ...(opts.plotId ? { plotId: opts.plotId } : {}),
        ...(opts.from || opts.to ? {
          date: {
            ...(opts.from ? { gte: parseInputDate(opts.from) } : {}),
            ...(opts.to ? { lte: parseInputDate(opts.to) } : {}),
          },
        } : {}),
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
  }

  async createStimulation(userId: string, dto: CreateStimulationDto) {
    await this.access.ensureCompany(userId, dto.companyId);
    const { date, ...rest } = dto;
    return this.prisma.stimulation.create({
      data: { ...rest, date: parseInputDate(date), createdById: userId, updatedById: userId },
    });
  }

  async updateStimulation(userId: string, id: string, dto: UpdateStimulationDto) {
    const cur = await this.prisma.stimulation.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    const { date, ...rest } = dto;
    return this.prisma.stimulation.update({
      where: { id },
      data: {
        ...rest,
        ...(date ? { date: parseInputDate(date) } : {}),
        updatedById: userId, version: { increment: 1 },
      },
    });
  }

  async deleteStimulation(userId: string, id: string) {
    const cur = await this.prisma.stimulation.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    return this.prisma.stimulation.update({
      where: { id },
      data: { isDeleted: true, deletedAt: getNow(), updatedById: userId, version: { increment: 1 } },
    });
  }

  // ---------- Concentrações de estimulação ----------
  async listStimulationConcentrations(userId: string, companyId: string) {
    await this.access.ensureCompany(userId, companyId);
    const total = await this.prisma.stimulationConcentration.count({ where: { companyId } });
    if (total === 0) {
      await this.prisma.stimulationConcentration.createMany({
        data: DEFAULT_STIM_CONCENTRATIONS.map((c, i) => ({ ...c, companyId, sortOrder: i })),
      });
    }
    return this.prisma.stimulationConcentration.findMany({
      where: { companyId, isDeleted: false },
      orderBy: [{ percent: 'asc' }, { sortOrder: 'asc' }],
    });
  }

  async createStimulationConcentration(userId: string, dto: CreateStimulationConcentrationDto) {
    await this.access.ensureCompany(userId, dto.companyId);
    return this.prisma.stimulationConcentration.create({
      data: { ...dto, ratio: dto.ratio.trim() },
    });
  }

  async updateStimulationConcentration(userId: string, id: string, dto: UpdateStimulationConcentrationDto) {
    const cur = await this.prisma.stimulationConcentration.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    return this.prisma.stimulationConcentration.update({
      where: { id },
      data: { ...dto, ...(dto.ratio ? { ratio: dto.ratio.trim() } : {}) },
    });
  }

  async deleteStimulationConcentration(userId: string, id: string) {
    const cur = await this.prisma.stimulationConcentration.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    await this.prisma.stimulationConcentration.update({ where: { id }, data: { isDeleted: true } });
    return { ok: true };
  }

  // ---------- Produtos de estimulação ----------
  async listStimulationProducts(userId: string, companyId: string) {
    await this.access.ensureCompany(userId, companyId);
    const total = await this.prisma.stimulationProduct.count({ where: { companyId } });
    if (total === 0) {
      await this.prisma.stimulationProduct.createMany({
        data: DEFAULT_STIM_PRODUCTS.map((name, i) => ({ name, companyId, sortOrder: i })),
      });
    }
    return this.prisma.stimulationProduct.findMany({
      where: { companyId, isDeleted: false },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createStimulationProduct(userId: string, dto: CreateStimulationProductDto) {
    await this.access.ensureCompany(userId, dto.companyId);
    const last = await this.prisma.stimulationProduct.findFirst({
      where: { companyId: dto.companyId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true },
    });
    return this.prisma.stimulationProduct.create({
      data: { ...dto, name: dto.name.trim(), sortOrder: dto.sortOrder ?? (last?.sortOrder ?? -1) + 1 },
    });
  }

  async updateStimulationProduct(userId: string, id: string, dto: UpdateStimulationProductDto) {
    const cur = await this.prisma.stimulationProduct.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    return this.prisma.stimulationProduct.update({
      where: { id },
      data: { ...dto, ...(dto.name ? { name: dto.name.trim() } : {}) },
    });
  }

  async deleteStimulationProduct(userId: string, id: string) {
    const cur = await this.prisma.stimulationProduct.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    await this.prisma.stimulationProduct.update({ where: { id }, data: { isDeleted: true } });
    return { ok: true };
  }

  // ---------- Photos ----------
  async listPhotos(userId: string, companyId: string, opts: { farmId?: string; category?: string; from?: string; to?: string } = {}) {
    await this.access.ensureCompany(userId, companyId);
    return this.prisma.photo.findMany({
      where: {
        companyId, isDeleted: false,
        ...(opts.farmId ? { farmId: opts.farmId } : {}),
        ...(opts.category ? { category: opts.category } : {}),
        ...(opts.from || opts.to ? {
          takenAt: {
            ...(opts.from ? { gte: parseInputDate(opts.from) } : {}),
            ...(opts.to ? { lte: parseInputDate(opts.to) } : {}),
          },
        } : {}),
      },
      orderBy: [{ takenAt: 'desc' }],
      take: 500,
    });
  }

  async createPhoto(userId: string, dto: CreatePhotoDto) {
    await this.access.ensureCompany(userId, dto.companyId);
    const { takenAt, ...rest } = dto;
    return this.prisma.photo.create({
      data: {
        ...rest,
        takenAt: takenAt ? parseInputDate(takenAt) : getNow(),
        createdById: userId, updatedById: userId,
      },
    });
  }

  async updatePhoto(userId: string, id: string, dto: UpdatePhotoDto) {
    const cur = await this.prisma.photo.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    const { takenAt, ...rest } = dto;
    return this.prisma.photo.update({
      where: { id },
      data: {
        ...rest,
        ...(takenAt ? { takenAt: parseInputDate(takenAt) } : {}),
        updatedById: userId, version: { increment: 1 },
      },
    });
  }

  async deletePhoto(userId: string, id: string) {
    const cur = await this.prisma.photo.findUnique({ where: { id } });
    if (!cur || cur.isDeleted) throw new NotFoundException();
    await this.access.ensureCompany(userId, cur.companyId);
    return this.prisma.photo.update({
      where: { id },
      data: { isDeleted: true, deletedAt: getNow(), updatedById: userId, version: { increment: 1 } },
    });
  }

  // ---------- History (timeline) ----------
  async history(userId: string, companyId: string, opts: { farmId?: string; from?: string; to?: string; limit?: number } = {}) {
    await this.access.ensureCompany(userId, companyId);
    const limit = Math.min(opts.limit ?? 200, 500);
    // Datas vindas do app são dias locais; o limite final precisa incluir o
    // dia inteiro, não apenas a meia-noite UTC do início do dia.
    const dateFilter = opts.from || opts.to ? {
      ...(opts.from ? { gte: new Date(`${opts.from}T00:00:00-03:00`) } : {}),
      ...(opts.to ? { lte: new Date(`${opts.to}T23:59:59.999-03:00`) } : {}),
    } : undefined;
    const farm = opts.farmId ? { farmId: opts.farmId } : {};
    const base = { companyId, isDeleted: false, ...farm };

    const [taps, dels, occ, tasks, stims, photos] = await Promise.all([
      this.prisma.tappingRecord.findMany({
        where: { ...base, ...(dateFilter ? { date: dateFilter } : {}) },
        orderBy: { date: 'desc' }, take: limit,
      }),
      this.prisma.productionDelivery.findMany({
        where: { ...base, ...(dateFilter ? { deliveryDate: dateFilter } : {}) },
        orderBy: { deliveryDate: 'desc' }, take: limit,
      }),
      this.prisma.occurrence.findMany({
        where: { ...base, ...(dateFilter ? { date: dateFilter } : {}) },
        orderBy: { date: 'desc' }, take: limit,
      }),
      this.prisma.scheduledTask.findMany({
        where: { ...base, ...(dateFilter ? { scheduledAt: dateFilter } : {}) },
        orderBy: { scheduledAt: 'desc' }, take: limit,
      }),
      this.prisma.stimulation.findMany({
        where: { ...base, ...(dateFilter ? { date: dateFilter } : {}) },
        orderBy: { date: 'desc' }, take: limit,
      }),
      this.prisma.photo.findMany({
        where: { ...base, ...(dateFilter ? { takenAt: dateFilter } : {}) },
        orderBy: { takenAt: 'desc' }, take: limit,
      }),
    ]);

    type Event = {
      id: string; kind: string; date: string; title: string; subtitle?: string;
      farmId?: string | null; meta?: Record<string, any>;
      status?: string | null;
    };
    const editorIds = [...new Set(taps.map((record) => record.updatedById).filter((id): id is string => Boolean(id)))];
    const editorUsers = editorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: editorIds } }, select: { id: true, fullName: true, email: true } })
      : [];
    const editorNames = new Map(editorUsers.map((user) => [user.id, user.fullName || user.email || 'Usuário']));
    const events: Event[] = [];

    for (const t of taps) {
      const enteredAt = tappingEntryAt(t);
      const reportedAfter = wasEnteredAfter(t.date, enteredAt);
      events.push({
        id: `tap-${t.id}`, kind: 'sangria',
        date: reportedAfter ? civilDateToIso(t.date) : tappingInstant(t),
        title: `Sangria — ${t.sangradorName}`,
        subtitle: [t.liters != null ? `${t.liters} L` : null, t.dryKg != null ? `${t.dryKg} kg secos` : null].filter(Boolean).join(' · '),
        farmId: t.farmId,
        status: t.status,
        meta: {
          recordId: t.id,
          recordDate: t.date.toISOString().slice(0, 10),
          sangradorName: t.sangradorName,
          tapperId: t.tapperId,
          plotId: t.plotId,
          tappingTableId: t.tappingTableId,
          taskExtent: t.taskExtent,
          endPeriod: t.endPeriod,
          treesExpected: t.treesExpected,
          treesTapped: t.treesTapped,
          notes: t.notes,
          version: t.version,
          updatedAt: t.updatedAt,
          updatedById: t.updatedById,
          updatedByName: editorNames.get(t.updatedById ?? '') ?? null,
          enteredAt,
          reportedAfter,
        },
      });
    }
    for (const d of dels) events.push({
      id: `del-${d.id}`, kind: 'producao', date: civilDateToIso(d.deliveryDate),
      title: `Entrega ${d.latexType ?? ''}`.trim(),
      subtitle: [d.netWeightKg != null ? `${d.netWeightKg} kg líq.` : null, d.drcAvgPercent != null ? `DRC ${d.drcAvgPercent}%` : null].filter(Boolean).join(' · '),
      farmId: d.farmId,
      status: d.status,
    });
    for (const o of occ) events.push({
      id: `occ-${o.id}`, kind: 'ocorrencia', date: o.type === 'checkin' && o.resolvedAt ? o.resolvedAt.toISOString() : civilDateToIso(o.date),
      title: (() => {
        const rainfall = /Milímetros de chuva:\s*([\d.,]+)\s*mm/i.exec(o.description ?? '')?.[1];
        return o.type === 'clima' && rainfall && !/\bmm\b/i.test(o.title) ? `Chuva ${rainfall} mm` : o.title;
      })(),
      subtitle: occurrenceSummary(o.type, o.severity, o.status),
      status: o.status,
      farmId: o.farmId,
      meta: {
        reportedAfter: wasEnteredAfter(o.date, o.createdAt),
        enteredAt: o.createdAt,
      },
    });
    for (const s of tasks) events.push({
      id: `task-${s.id}`, kind: 'agenda', date: s.scheduledAt.toISOString(),
      title: s.title, subtitle: `${s.category} · ${s.status}`, farmId: s.farmId,
      status: s.status,
    });
    for (const s of stims) events.push({
      id: `stim-${s.id}`, kind: 'estimulacao', date: civilDateToIso(s.date),
      title: `Estimulação — ${s.product}`,
      subtitle: [s.concentration, s.method].filter(Boolean).join(' · '),
      farmId: s.farmId,
    });
    for (const p of photos) events.push({
      id: `photo-${p.id}`, kind: 'fotografia', date: p.takenAt.toISOString(),
      title: p.caption || 'Fotografia',
      subtitle: p.category ?? undefined,
      farmId: p.farmId, meta: { url: p.url },
    });

    events.sort((a, b) => (a.date < b.date ? 1 : -1));
    return events.slice(0, limit);
  }

  // ---------- Records Creation ----------
  async createProduction(userId: string, dto: CreateProductionDeliveryDto) {
    await this.access.ensureCompany(userId, dto.companyId);
    const { deliveryDate, ...rest } = dto;
    return this.prisma.productionDelivery.create({
      data: { ...rest, deliveryDate: parseInputDate(deliveryDate), createdById: userId, updatedById: userId },
    });
  }

}
