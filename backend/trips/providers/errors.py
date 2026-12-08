class ProviderUnavailable(Exception):
    """An external service failed or returned unusable data. Retrying may work."""


class NoRoute(Exception):
    """No drivable truck route joins the two places."""
