import { annotationPolicy, type AnnotationPolicy } from './normalization.js';

type VeupathdbSite = {
  id: string;
  label: string;
  host: string;
  description: string;
  annotationPolicy: AnnotationPolicy | null;
};

// Only component sites with authenticated discovery and raw-file evidence are exposed.
export const veupathdbSites: readonly VeupathdbSite[] = [
  {
    id: 'FungiDB',
    label: 'FungiDB',
    host: 'fungidb.org',
    description: 'Fungi and oomycetes',
    annotationPolicy,
  },
  {
    id: 'MicrosporidiaDB',
    label: 'MicrosporidiaDB',
    host: 'microsporidiadb.org',
    description: 'Microsporidian parasites',
    annotationPolicy,
  },
  {
    id: 'HostDB',
    label: 'HostDB',
    host: 'hostdb.org',
    description: 'Hosts of eukaryotic pathogens',
    annotationPolicy,
  },
  {
    id: 'ToxoDB',
    label: 'ToxoDB',
    host: 'toxodb.org',
    description: 'Toxoplasma and related organisms',
    annotationPolicy,
  },
  {
    id: 'PlasmoDB',
    label: 'PlasmoDB',
    host: 'plasmodb.org',
    description: 'Plasmodium parasites',
    annotationPolicy,
  },
];

export function siteFor(id: string | undefined) {
  const site = veupathdbSites.find(site => site.id === id);
  if (!site) {
    throw new Error('Select a supported VEuPathDB site.');
  }
  return site;
}
