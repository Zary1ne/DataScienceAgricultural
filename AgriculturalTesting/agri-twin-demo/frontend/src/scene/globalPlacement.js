function regionBounds(region) {
  const cells = Array.isArray(region?.cells) ? region.cells : [];
  if (!cells.length) return null;
  const ox = Number(region.originXZ?.x) || 0;
  const oz = Number(region.originXZ?.z) || 0;
  return cells.reduce((bounds, cell) => ({
    minX: Math.min(bounds.minX, ox + cell.centerXZ.x - cell.widthM / 2),
    maxX: Math.max(bounds.maxX, ox + cell.centerXZ.x + cell.widthM / 2),
    minZ: Math.min(bounds.minZ, oz + cell.centerXZ.z - cell.depthM / 2),
    maxZ: Math.max(bounds.maxZ, oz + cell.centerXZ.z + cell.depthM / 2),
  }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
}

export function getFieldBounds(regions = []) {
  return regions.map(regionBounds).filter(Boolean);
}

export function globalDeviceClearance(type) {
  if (type === "irrigationStation" || type === "drainageStation") return 6;
  if (type === "heater" || type === "humidifierStation" || type === "dehumidifierStation") return 3.2;
  return 1.6;
}

export function isGlobalPlacementAllowed(type, x, z, regions = []) {
  const px = Number(x);
  const pz = Number(z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return false;
  const clearance = globalDeviceClearance(type);
  return getFieldBounds(regions).every((bounds) =>
    px <= bounds.minX - clearance ||
    px >= bounds.maxX + clearance ||
    pz <= bounds.minZ - clearance ||
    pz >= bounds.maxZ + clearance
  );
}

export function constrainGlobalPlacement(type, x, z, regions = []) {
  const px = Number(x);
  const pz = Number(z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
  if (isGlobalPlacementAllowed(type, px, pz, regions)) return { x: px, z: pz };

  const clearance = globalDeviceClearance(type);
  const candidates = [];
  for (const bounds of getFieldBounds(regions)) {
    candidates.push(
      { x: bounds.minX - clearance, z: pz },
      { x: bounds.maxX + clearance, z: pz },
      { x: px, z: bounds.minZ - clearance },
      { x: px, z: bounds.maxZ + clearance },
    );
  }
  const valid = candidates.filter((point) =>
    isGlobalPlacementAllowed(type, point.x, point.z, regions)
  );
  if (!valid.length) return null;
  valid.sort((a, b) =>
    ((a.x - px) ** 2 + (a.z - pz) ** 2) - ((b.x - px) ** 2 + (b.z - pz) ** 2)
  );
  return valid[0];
}

export function nearestFieldCenter(x, z, regions = []) {
  const px = Number(x);
  const pz = Number(z);
  let nearest = null;
  let bestDistance = Infinity;
  for (const bounds of getFieldBounds(regions)) {
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const distance = (centerX - px) ** 2 + (centerZ - pz) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = { x: centerX, z: centerZ };
    }
  }
  return nearest;
}

export function nearestFieldPoint(x, z, regions = []) {
  const px = Number(x);
  const pz = Number(z);
  let nearest = null;
  let bestDistance = Infinity;
  for (const bounds of getFieldBounds(regions)) {
    const point = {
      x: Math.max(bounds.minX, Math.min(bounds.maxX, px)),
      z: Math.max(bounds.minZ, Math.min(bounds.maxZ, pz)),
    };
    const distance = (point.x - px) ** 2 + (point.z - pz) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = point;
    }
  }
  return nearest;
}

export function globalDeviceRotation(type, x, z, regions = [], fallback = 0) {
  const target = nearestFieldPoint(x, z, regions);
  if (!target) return fallback;
  const dx = target.x - Number(x);
  const dz = target.z - Number(z);
  if (type === "irrigationStation" || type === "drainageStation") {
    // Pipe outlets are modelled toward local -X.
    return Math.atan2(dz, -dx);
  }
  return fallback;
}
