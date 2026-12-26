import { useState, useEffect } from "react";
import L from "leaflet";
import { useMap, TileLayer } from "react-leaflet";

// Use the map's real Web Mercator coordinates if external tiles cannot be reached.
export default function Basemap() {
  const [offline, setOffline] = useState(false);
  const map = useMap();
  useEffect(() => {
    if (!offline) return;
    const Grid = L.GridLayer.extend({
      createTile(coords) {
        const tile = document.createElement("div");
        tile.className = "geo-cell";
        const point = map
          .unproject(
            L.point(coords.x, coords.y).scaleBy(this.getTileSize()),
            coords.z,
          )
          .wrap();
        tile.textContent =
          point.lat.toFixed(5) + "°, " + point.lng.toFixed(5) + "°";
        return tile;
      },
    });
    const grid = new Grid({
      tileSize: 192,
      noWrap: true,
      attribution: "Coordinate grid · street tiles unavailable",
    }).addTo(map);
    return () => {
      map.removeLayer(grid);
    };
  }, [offline, map]);
  return offline ? null : (
    <TileLayer
      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      eventHandlers={{ tileerror: () => setOffline(true) }}
    />
  );
}
