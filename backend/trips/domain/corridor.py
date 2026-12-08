"""Choose where to sample weather for the heatmap."""

from math import ceil, cos, floor, radians

from .geometry import EARTH_RADIUS_MILES, LatLon, miles_between

CORRIDOR_MILES = 35
FINEST_SPACING = 0.25
SPACING_GROWTH = 1.15
MILES_PER_DEGREE = radians(1) * EARTH_RADIUS_MILES


def corridor_cells(points: list[LatLon], max_cells: int = 150) -> tuple[list[LatLon], float]:
    """Cover the land around `points` with the finest grid that fits the budget.

    Return the grid cells and the spacing between them in degrees.
    """
    spacing = FINEST_SPACING
    while len(cells := _grid_near(points, spacing)) > max_cells:
        spacing = round(spacing * SPACING_GROWTH, 2)
    return sorted(cells), spacing


def _grid_near(points: list[LatLon], spacing: float) -> set[LatLon]:
    # The margin gives the corridor's edge grid cells to interpolate between.
    radius = CORRIDOR_MILES + spacing * MILES_PER_DEGREE / 2
    lat_reach = radius / MILES_PER_DEGREE
    cells = set()
    for lat, lon in points:
        lon_reach = lat_reach / max(0.1, cos(radians(lat)))
        for row in range(ceil((lat - lat_reach) / spacing), floor((lat + lat_reach) / spacing) + 1):
            for column in range(
                ceil((lon - lon_reach) / spacing), floor((lon + lon_reach) / spacing) + 1
            ):
                cell = (round(row * spacing, 2), round(column * spacing, 2))
                if cell not in cells and miles_between(cell, (lat, lon)) <= radius:
                    cells.add(cell)
    return cells
