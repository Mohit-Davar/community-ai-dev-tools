export interface PageFilters {
  audience?: string;
  product?: string;
  provider?: string;
  source?: string;
}

/** Expects `sources` to be joined as `s`. */
export const FILTERS = `
  ($product IS NULL OR s.product_id = $product)
  AND ($source IS NULL OR s.id = $source)
  AND ($provider IS NULL OR s.provider_id = $provider)
  AND ($audience IS NULL OR s.audience_id = $audience)
`;

export function filterParams({
  audience,
  product,
  provider,
  source,
}: PageFilters) {
  return {
    $audience: audience ?? null,
    $product: product ?? null,
    $provider: provider ?? null,
    $source: source ?? null,
  };
}
