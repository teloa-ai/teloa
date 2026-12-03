export const materialEmbeddingSchema = `
  CREATE TABLE workspace_embedding_models(
    workspace_id uuid PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
    provider text NOT NULL CHECK (provider IN ('qwen3-embedding-0.6b','embeddinggemma-2')),
    profile_hash text NOT NULL CHECK (profile_hash ~ '^[0-9a-f]{64}$')
  );
  CREATE TABLE material_passage_embeddings(
    document_id uuid NOT NULL, version integer NOT NULL, ordinal integer NOT NULL, profile_hash text NOT NULL,
    embedding real[] NOT NULL CHECK (array_ndims(embedding)=1 AND cardinality(embedding)=1024),
    PRIMARY KEY(document_id,version,ordinal,profile_hash),
    FOREIGN KEY(document_id,version,ordinal) REFERENCES material_search_passages ON DELETE CASCADE
  );`
