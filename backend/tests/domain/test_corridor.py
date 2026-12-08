from trips.domain.corridor import corridor_cells
from trips.domain.geometry import miles_between


def test_cells_surround_a_short_route():
    points = [(40 + i / 4, -90.0) for i in range(5)]
    cells, spacing = corridor_cells(points)
    assert 0 < len(cells) <= 150
    assert all(min(miles_between(cell, p) for p in points) <= 35 + spacing * 35 for cell in cells)
    assert any(lon < -90 for _, lon in cells) and any(lon > -90 for _, lon in cells)


def test_coast_to_coast_stays_within_budget_and_covers_the_route():
    points = [(40.7 - i * 0.06, -74 - i * 0.4) for i in range(111)]
    cells, spacing = corridor_cells(points)
    assert 100 < len(cells) <= 150
    assert spacing > 0.25
    assert all(min(miles_between(cell, p) for cell in cells) < 70 for p in points)
