import assert from 'node:assert/strict';

// Compare the publisher's index, accepted detail pages and delivered records.
// A new category or a second authority is legitimate. A substituted authority fails.
export function publishedCategories(manifest) {
  const ids = manifest.publisher_inventory.record_ids.filter(id => id.startsWith('CATEGORY-'));
  assert.ok(ids.length, 'NARA category index is empty');
  assert.equal(new Set(ids).size, ids.length, 'Duplicate NARA category in the index');
  const details = new Map();
  for (const entry of manifest.results) {
    assert.equal(entry.status, 'OK', entry.slug);
    const id = 'CATEGORY-' + entry.slug.toUpperCase();
    assert.ok(!details.has(id), 'Duplicate detail for ' + id);
    details.set(id, entry);
  }
  assert.deepEqual([...details.keys()].sort(), ids.sort(), 'NARA category identity mismatch');
  return details;
}

export function assertCategoryProjection(manifest, categories) {
  const expected = publishedCategories(manifest);
  assert.deepEqual(categories.map(node => node.metadata.item_id).sort(), [...expected.keys()].sort());
  for (const { metadata: { item_id: id, cui_registry: detail } } of categories) {
    const source = expected.get(id);
    for (const field of ['designation', 'banner_marking', 'banner_marking_context',
      'category_marking', 'alternative_banner_markings', 'detail_url']) {
      assert.deepEqual(detail[field] ?? null, source[field] ?? null, id + ' ' + field);
    }
    const authorities = detail.authorities.map(({ publisher_authority_url: original, ...authority }) => {
      if (!original) return authority;
      const url = new URL(original, source.detail_url);
      assert.equal(url.origin, 'https://www.archives.gov', id);
      assert.equal(authority.authority_url, url.href, id);
      return { ...authority, authority_url: original };
    });
    assert.deepEqual(authorities, source.authorities, id + ' publisher authorities');
  }
}
