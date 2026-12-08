"""Choose where to sample weather for the heatmap."""

from math import ceil, cos, floor, radians

from .geometry import EARTH_RADIUS_MILES, LatLon, miles_between

CORRIDOR_MILES = 35
GRID_STEP_DEGREES = 0.25
MILES_PER_DEGREE = radians(1) * EARTH_RADIUS_MILES


def corridor_cells(points: list[LatLon], max_cells: int = 150) -> list[LatLon]:
    """Cover the land around `points` with the finest grid that fits the budget."""
    spacing = GRID_STEP_DEGREES
    while len(cells := _grid_near(points, spacing)) > max_cells:
        spacing += GRID_STEP_DEGREES
    return sorted(cells)


def _grid_near(points: list[LatLon], spacing: float) -> set[LatLon]:
    radius = max(CORRIDOR_MILES, spacing * MILES_PER_DEGREE)
    lat_reach = radius / MILES_PER_DEGREE
    cells = set()
    for lat, lon in points:
        lon_reach = lat_reach / max(0.1, cos(radians(lat)))
        for row in range(ceil((lat - lat_reach) / spacing), floor((lat + lat_reach) / spacing) + 1):
            for column in range(
                ceil((lon - lon_reach) / spacing), floor((lon + lon_reach) / spacing) + 1
            ):
                cell = (row * spacing, column * spacing)
                if cell not in cells and miles_between(cell, (lat, lon)) <= radius:
                    cells.add(cell)
    return cells
