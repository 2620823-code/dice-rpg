# Isolated Effect Asset Preview

This folder is a standalone image-library preview. It is not imported by the DICE RPG game runtime.

## Expected asset location

Copy the prepared package contents so that the repository contains:

- `assets/effect-library/manifest.json`
- `assets/effect-library/assets/*.png`

The preview page is located at:

- `tools/effect-library-preview/index.html`

## Safety boundary

- Does not edit or import the combat renderer.
- Does not change skill execution, battle state, HP/SP, or character animation.
- Does not replace or delete the existing VFX atlas.
- Does not automatically connect the new assets to combat.

## Validation

The page fetches the manifest and renders a separate gallery. A successful manifest read does not prove every image loaded; each image is checked independently by its browser load/error event.
