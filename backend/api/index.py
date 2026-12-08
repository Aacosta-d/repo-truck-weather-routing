"""Vercel entry point: serves the whole Django app as one function."""

from config.wsgi import application as app

__all__ = ["app"]
