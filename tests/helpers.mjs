import { MODEL_CATALOG } from '../skills/spec-relay/scripts/lib/presets.mjs'

export function modelCatalogIds() {
  return Object.values(MODEL_CATALOG)
    .flat()
    .map((model) => model.id)
}
