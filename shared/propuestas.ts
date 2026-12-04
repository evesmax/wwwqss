export const MAX_PROPUESTA_BYTES = 10 * 1024 * 1024;

export interface VersionDto { id: number; numero: number; filename: string; mime: string; size: number; nota: string; retirada: boolean; vigente: boolean; url: string; creadaPor: string | null; createdAt: string }
/** versiones: numero descendente */
export interface PropuestaDto { id: number; oportunidadId: number; titulo: string; activa: boolean; url: string; createdAt: string; versiones: VersionDto[] }
export interface ClientePropuestasDto {
  cliente: { id: number; codigo: string; nombreNegocio: string; nombreContacto: string; telefonoContacto: string };
  oportunidades: { id: number; codigo: string; nombre: string; estado: string; propuestas: PropuestaDto[] }[];
}
