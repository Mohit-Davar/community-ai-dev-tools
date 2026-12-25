/**
 * Represents a hierarchical node within the documentation tree parsed from `SUMMARY.md`.
 *
 * @property children - Nested sub-pages/sections under this node.
 * @property path     - The relative path or URL targeted by the node's link (e.g., "getting-started.md").
 * @property title    - The extracted plain text display title of the link.
 */
export interface SummaryNode {
  children: SummaryNode[];
  path: string;
  title: string;
}

/**
 * Represents a page flattened from the documentation tree.
 */
export interface FlattenedPage {
  parentPath: string | null;
  path: string;
  title: string;
}
