export * from "../../../shared/cultivation-progress";

export function requiredCapabilityKeys(input: {
  model: string;
  quality?: string;
  references?: number;
  hasMask?: boolean;
  operation?: "standard" | "inpaint" | "outpaint";
}) {
  const keys = new Set<string>();
  const model = input.model.toLowerCase();
  if (input.quality === "high") keys.add("generation.hd");
  if (input.hasMask || input.operation === "inpaint")
    keys.add("generation.inpaint");
  if (input.operation === "outpaint") keys.add("generation.outpaint");
  if ((input.references || 0) > 0) keys.add("generation.references");
  if (
    model.includes("gpt-image") ||
    model.includes("dall-e") ||
    model.includes("dalle")
  )
    keys.add("model.gpt-image");
  if (model.includes("gemini")) keys.add("model.gemini");
  if (model.includes("flux")) keys.add("model.flux");
  return Array.from(keys).sort();
}
