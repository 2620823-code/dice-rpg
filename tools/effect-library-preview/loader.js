/**
 * Isolated image-library loader for the DICE RPG asset preview.
 * This module is intentionally not imported by the game runtime.
 */
const IMAGE_KEYS = ["src", "path", "file", "filename", "fileName", "name"];

function getAssetList(manifest) {
  if (Array.isArray(manifest)) return manifest;
  for (const key of ["assets", "files", "images", "items"]) {
    if (Array.isArray(manifest?.[key])) return manifest[key];
  }
  throw new Error("manifest must contain an assets/files/images/items array");
}

function getAssetPath(entry) {
  if (typeof entry === "string") return entry;
  if (!entry || typeof entry !== "object") return null;
  for (const key of IMAGE_KEYS) {
    if (typeof entry[key] === "string" && entry[key].trim()) {
      const value = entry[key].trim();
      return value.includes("/") ? value : `assets/${value}`;
    }
  }
  return null;
}

export async function loadEffectLibrary(manifestUrl) {
  const response = await fetch(manifestUrl, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`Manifest request failed: HTTP ${response.status}`);
  }

  const manifest = await response.json();
  const entries = getAssetList(manifest);
  const baseUrl = new URL(".", new URL(manifestUrl, window.location.href));

  const assets = entries
    .map((entry, index) => {
      const path = getAssetPath(entry);
      if (!path) return null;
      const metadata = typeof entry === "object" && entry ? entry : {};
      return {
        id: String(metadata.id ?? metadata.filename ?? metadata.file ?? index + 1),
        name: String(metadata.filename ?? metadata.fileName ?? metadata.name ?? path.split("/").pop()),
        path,
      url: new URL(path.startsWith("/") ? path.slice(1) : path, baseUrl).href,
        width: Number(metadata.width) || null,
        height: Number(metadata.height) || null,
        sourceRow: metadata.sourceRow ?? metadata.row ?? null
      };
    })
    .filter(Boolean);

  if (!assets.length) {
    throw new Error("No image paths were found in the manifest");
  }

  return { manifest, assets };
}

export function renderEffectLibrary(container, assets) {
  if (!container) throw new Error("A preview container is required");
  const fragment = document.createDocumentFragment();

  for (const asset of assets) {
    const card = document.createElement("figure");
    card.className = "asset-card";

    const image = document.createElement("img");
    image.src = asset.url;
    image.alt = asset.name;
    image.loading = "lazy";
    image.decoding = "async";

    const caption = document.createElement("figcaption");
    caption.textContent = asset.name;

    image.addEventListener("error", () => {
      image.hidden = true;
      const error = document.createElement("p");
      error.className = "asset-error";
      error.textContent = "이미지를 불러오지 못했습니다.";
      card.insertBefore(error, caption);
    }, { once: true });

    card.append(image, caption);
    fragment.append(card);
  }

  container.replaceChildren(fragment);
}
