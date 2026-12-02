import type { PrintTemplateType } from '../types';

export const OFFICIAL_DOCTOR_NAME = 'Dr. Jhaxel Ameed García Rizo';

export const DEFAULT_PRINT_TEMPLATE: PrintTemplateType = 'ORTHO_SPINE_GENERICA';

export interface PrintTemplateOption {
  value: PrintTemplateType;
  label: string;
  badge: string;
}

export const PRINT_TEMPLATE_OPTIONS: PrintTemplateOption[] = [
  {
    value: 'ORTHO_SPINE_GENERICA',
    label: 'Plantilla Base Ortho Spine Center (Sin nombre de médico ni DRX 9000)',
    badge: 'Base Ortho Spine'
  },
  {
    value: 'MEDICO_PERSONALIZADO',
    label: 'Ortho Spine Center + Datos del Médico (Sin DRX 9000)',
    badge: 'Ortho Spine + Médico'
  },
  {
    value: 'PRINCIPAL_DRX',
    label: 'Ortho Spine Center + Dr. Jhaxel Ameed García Rizo (Con marca de agua DRX 9000)',
    badge: 'Ortho Spine / DRX 9000'
  }
];

export function isOfficialDoctor(name?: string | null): boolean {
  if (!name || !name.trim()) return false;
  const clean = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return clean.includes('jhaxel') || clean.includes('ameed');
}

export function normalizePrintTemplate(
  value?: string | null,
  professionalName?: string | null
): PrintTemplateType {
  switch (value) {
    case 'PRINCIPAL_DRX':
    case 'MEDICO_PERSONALIZADO':
    case 'ORTHO_SPINE_GENERICA':
      return value;
    case 'GENERICA_MEDICO':
      // Legacy value: keep the official doctor on the DRX template, otherwise the
      // doctor's own data is printed with the institutional logo.
      return isOfficialDoctor(professionalName) ? 'PRINCIPAL_DRX' : 'MEDICO_PERSONALIZADO';
    default:
      if (isOfficialDoctor(professionalName)) return 'PRINCIPAL_DRX';
      return DEFAULT_PRINT_TEMPLATE;
  }
}

export function printTemplateLabel(value?: string | null, professionalName?: string | null): string {
  const normalized = normalizePrintTemplate(value, professionalName);
  return PRINT_TEMPLATE_OPTIONS.find((option) => option.value === normalized)?.label ?? normalized;
}

export function printTemplateBadge(value?: string | null, professionalName?: string | null): string {
  const normalized = normalizePrintTemplate(value, professionalName);
  return PRINT_TEMPLATE_OPTIONS.find((option) => option.value === normalized)?.badge ?? normalized;
}
