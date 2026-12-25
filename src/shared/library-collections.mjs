export const LIBRARY_COLLECTIONS = [
  { id: 'configuration', name: 'STIGs & SRGs', heading: 'Configuration guidance', ids: ['disa-stig', 'disa-srg', 'disa-cci'] },
  { id: 'controls', name: 'Controls', heading: 'Controls & secure development', ids: ['nist-800-53', 'nist-800-171', 'nist-800-172', 'nist-ssdf', 'nist-critical-software', 'nist-800-171-rev2'] },
  { id: 'frameworks', name: 'Frameworks', heading: 'Frameworks & programs', ids: ['csf-2', 'cmmc-2', 'nist-ai-rmf', 'dod-rai', 'nist-csf-1.1'] },
  { id: 'assessment', name: 'Assessment', heading: 'Assessment & baselines', ids: ['nist-800-53a', 'nist-800-53b', 'microsoft-zt-maturity'] },
  { id: 'risk', name: 'Risk & FedRAMP', heading: 'Risk & FedRAMP', ids: ['fips-199', 'fips-200', 'nist-800-37', 'fedramp-2026', 'cui-policy', 'fedramp-rev5'] },
  { id: 'architecture', name: 'Architecture', heading: 'Architecture & devices', ids: ['nist-zt', 'dod-zt', 'nist-iot-cybersecurity', 'nist-mobile-threats'] },
  { id: 'threats', name: 'Threats', heading: 'Threats & defense', ids: ['mitre-attack', 'mitre-attack-ics', 'mitre-d3fend'] },
  { id: 'references', name: 'References', heading: 'Additional references', ids: ['cisa-cpg', 'fisma-reference'] }
];
