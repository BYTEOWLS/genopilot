// Only component sites with authenticated discovery and raw-file evidence are exposed.
export const veupathdbSites = [
  { id: 'FungiDB', label: 'FungiDB', host: 'fungidb.org', description: 'Fungi and oomycetes' },
  {
    id: 'MicrosporidiaDB',
    label: 'MicrosporidiaDB',
    host: 'microsporidiadb.org',
    description: 'Microsporidian parasites',
  },
  {
    id: 'HostDB',
    label: 'HostDB',
    host: 'hostdb.org',
    description: 'Hosts of eukaryotic pathogens',
  },
  {
    id: 'ToxoDB',
    label: 'ToxoDB',
    host: 'toxodb.org',
    description: 'Toxoplasma and related organisms',
  },
  { id: 'PlasmoDB', label: 'PlasmoDB', host: 'plasmodb.org', description: 'Plasmodium parasites' },
] as const;

export function siteFor(id: string | undefined) {
  const site = veupathdbSites.find(site => site.id === id);
  if (!site) {
    throw new Error('Select a supported VEuPathDB site.');
  }
  return site;
}
