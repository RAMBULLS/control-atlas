import MiniSearch from "minisearch";

const indexes = new WeakMap();

function indexFor(documents) {
  const cached = indexes.get(documents);
  if (cached) return cached;
  const index = new MiniSearch({
    fields: [
      "name",
      "shortName",
      "summary",
      "whyIncluded",
      "searchableText",
    ],
    storeFields: ["id"],
    searchOptions: {
      boost: { name: 4, shortName: 4, whyIncluded: 2 },
      prefix: true,
      fuzzy: 0.15,
    },
  });
  index.addAll(documents.map((document) => ({
    ...document,
    searchableText: [
      document.searchableText,
      document.cardPurpose,
      document.publisher,
      document.publisherType,
      document.resourceType,
      document.accessType,
      document.costType,
      ...(document.searchAliases || []),
      ...(document.searchKeywords || []),
      ...(document.frameworks || []),
      ...(document.programs || []),
      ...(document.lifecycleStages || []),
      ...(document.audiences || []),
      ...(document.technologyScopes || []),
      ...(document.featuredCollections || []),
    ].filter(Boolean).join(" "),
  })));
  indexes.set(documents, index);
  return index;
}

export function searchResourceDocuments(documents, query, limit = Infinity) {
  const normalized = String(query || "").trim();
  if (!normalized) {
    return documents.slice(0, limit).map((document) => ({
      document,
      evidence: [],
    }));
  }
  const exactQuery = normalized.toLocaleLowerCase();
  const exact = documents.flatMap(document => {
    const evidence = ["name", "shortName"].filter(field =>
      String(document[field] || "").trim().toLocaleLowerCase() === exactQuery);
    return evidence.length ? [{ document, evidence }] : [];
  });
  // Keep exact identities first. A short name can also name a family, such
  // as STIG Manager and STIG Manager Client Modules. Only include actual
  // name continuations, never fuzzy matches or mentions in other summaries.
  if (exact.length) {
    const matched = new Set(exact.map(row => row.document.id));
    const family = documents.filter(document => !matched.has(document.id)
      && String(document.name || "").trim().toLocaleLowerCase().startsWith(exactQuery + " "));
    return [...exact, ...family.map(document => ({ document, evidence: ["name"] }))].slice(0, limit);
  }
  const byId = new Map(documents.map((document) => [document.id, document]));
  return indexFor(documents)
    .search(normalized)
    .slice(0, limit)
    .map((result) => ({
      document: byId.get(result.id),
      evidence: Object.keys(result.match || {}),
    }))
    .filter((entry) => entry.document);
}
