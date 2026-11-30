import pytest

from backend.app.services.billing import get_plan_limit

@pytest.mark.parametrize(
    "plan,expected",
    [
        ("free", 20),
        ("pro", 500),
        ("max", 2000),
        ("lifetime", 500),  # legacy mapping
        ("unknown", 20),    # defaults to free
    ],
)
def test_get_plan_limit(plan, expected):
    assert get_plan_limit(plan) == expected