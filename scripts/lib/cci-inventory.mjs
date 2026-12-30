import { createHash } from 'node:crypto';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { approvedDisaArchive } from './disa-public-inventory.mjs';

// An observed ZIP is not an admitted list. The normalized CCI catalog and
// the mappings have one publisher, version, URL and archive digest.
export function admittedCciInput(catalog, mappings) {
  const inventory = catalog?.publisher_inventory;
  if (catalog?.source_key !== 'disa-cci-list' || !catalog.source_version ||
      !/^sha256:[a-f0-9]{64}$/.test(catalog.checksum || '') ||
      inventory?.source_sha256 !== catalog.checksum ||
      !Number.isSafeInteger(inventory.source_byte_length) || inventory.source_byte_length <= 0 ||
      inventory.publisher_version !== catalog.source_version ||
      !catalog.records?.length || inventory.imported_count !== catalog.records.length ||
      mappings?.source_key !== 'disa-cci-nist-references' || !Array.isArray(mappings.relationships) ||
      mappings.source_artifact !== catalog.source_artifact || mappings.checksum !== catalog.checksum ||
      mappings.source_version !== catalog.source_version) throw new Error('CCI archive and admitted projections disagree');
  return { url: approvedDisaArchive(catalog.source_artifact), sha256: catalog.checksum,
    byte_length: inventory.source_byte_length, publisher_version: catalog.source_version,
    record_count: catalog.records.length, relationship_count: mappings.relationships.length };
}

export function assertCciInventory(xml, records) {
  if (XMLValidator.validate(xml) !== true) throw new Error('Malformed publisher CCI XML');
  const raw = new XMLParser({ ignoreAttributes: false, isArray: (name) => name === 'cci_item' }).parse(xml);
  const items = raw.cci_list?.cci_items?.cci_item;
  if (!Array.isArray(items) || !items.length) throw new Error('Empty publisher CCI inventory');
  const ids = items.map((item) => item['@_id']);
  const imported = records.map((record) => record.id);
  if (ids.some((id) => !/^CCI-\d{6}$/.test(id)) || new Set(ids).size !== ids.length ||
      new Set(imported).size !== imported.length || JSON.stringify([...ids].sort()) !== JSON.stringify([...imported].sort())) {
    throw new Error('Publisher CCI identity reconciliation failed');
  }
  const hash = `sha256:${createHash('sha256').update(JSON.stringify([...ids].sort())).digest('hex')}`;
  return { raw_count: ids.length, eligible_count: ids.length, imported_count: imported.length,
    excluded: [], raw_identity_sha256: hash, imported_identity_sha256: hash };
}
