import terms from '../../data/curated/taxonomy-terms.json' with { type: 'json' };
import relationships from '../../data/curated/taxonomy-relationships.json' with { type: 'json' };
import identities from '../../data/curated/identity-registry.json' with { type: 'json' };

// The source transaction and the reader use the same tracked taxonomy inputs.
// Generated output remains an audited projection, never a startup prerequisite.
export function assembleTaxonomyRegistry(termDocument, relationshipDocument, identityDocument, generatedAt) {
  const identityByTerm = new Map(identityDocument.identities.flatMap((identity) =>
    identity.term_ids.map((term) => [term, identity.key])));
  return {
    schema_version: '1.0',
    ...(generatedAt ? { generated_at: generatedAt } : {}),
    source: {
      terms_version: termDocument.schema_version,
      relationships_version: relationshipDocument.schema_version,
      identity_version: identityDocument.schema_version,
    },
    dimensions: termDocument.dimensions,
    terms: termDocument.terms.map((term) => ({ ...term, identity_key: term.identity_key ?? identityByTerm.get(term.id) ?? null })),
    relationships: relationshipDocument.relationships,
    identities: identityDocument.identities,
  };
}

export default assembleTaxonomyRegistry(terms, relationships, identities);
