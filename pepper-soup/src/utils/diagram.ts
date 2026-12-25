import type { Diagram } from "@/types/index";

const MAX_NODES = 15;

/** Returns why a diagram cannot be rendered, or null when it is valid. */
export function diagramProblem(diagram: Diagram | undefined): string | null {
  if (!diagram) return "has no diagram";
  const ids = diagram.nodes.map((node) => node.id);
  if (diagram.nodes.length < 3)
    return "needs at least three nodes; two boxes say nothing a sentence cannot";
  if (diagram.nodes.length > MAX_NODES)
    return `has more than ${MAX_NODES} nodes; split it`;
  if (new Set(ids).size !== ids.length) return "has duplicate node ids";
  if (diagram.nodes.some((node) => !node.label.trim()))
    return "has a node without a label";
  if (diagram.edges.length < 2) return "needs at least two edges";
  const known = new Set(ids);
  const dangling = diagram.edges.find(
    (edge) => !known.has(edge.from) || !known.has(edge.to)
  );
  if (dangling)
    return `has an edge to an unknown node (${dangling.from} → ${dangling.to})`;
  return null;
}

/** All visible text in the diagram, used by the number and identifier checks. */
export function diagramText(diagram: Diagram | undefined): string {
  if (!diagram) return "";
  return [
    ...diagram.nodes.map((node) => node.label),
    ...diagram.edges.map((edge) => edge.label ?? ""),
  ].join("\n");
}

// Characters that break Mermaid labels are replaced rather than escaped, since
// escaping rules differ between diagram types.
function label(text: string): string {
  return text
    .replace(/["`]/g, "'")
    .replace(/[|;#]/g, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Renders a diagram as Mermaid. Node ids are generated (n1, n2, ...) so model
 * ids such as "end" or "graph" can never collide with Mermaid keywords.
 */
export function toMermaid(diagram: Diagram): string {
  const idOf = new Map(diagram.nodes.map((node, i) => [node.id, `n${i + 1}`]));
  const edge = (from: string, to: string) => [idOf.get(from)!, idOf.get(to)!];

  switch (diagram.kind) {
    case "flowchart":
      return [
        "flowchart TD",
        ...diagram.nodes.map((node) => `  ${idOf.get(node.id)}["${label(node.label)}"]`),
        ...diagram.edges.map((e) => {
          const [a, b] = edge(e.from, e.to);
          return e.label?.trim()
            ? `  ${a} -->|"${label(e.label)}"| ${b}`
            : `  ${a} --> ${b}`;
        }),
      ].join("\n");
    case "state":
      return [
        "stateDiagram-v2",
        ...diagram.nodes.map(
          (node) => `  state "${label(node.label)}" as ${idOf.get(node.id)}`
        ),
        ...diagram.edges.map((e) => {
          const [a, b] = edge(e.from, e.to);
          return e.label?.trim()
            ? `  ${a} --> ${b} : ${label(e.label)}`
            : `  ${a} --> ${b}`;
        }),
      ].join("\n");
    case "sequence":
      return [
        "sequenceDiagram",
        ...diagram.nodes.map(
          (node) => `  participant ${idOf.get(node.id)} as ${label(node.label)}`
        ),
        ...diagram.edges.map((e) => {
          const [a, b] = edge(e.from, e.to);
          return `  ${a}->>${b}: ${label(e.label ?? "") || " "}`;
        }),
      ].join("\n");
  }
}
