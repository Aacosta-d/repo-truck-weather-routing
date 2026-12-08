from django.urls import path

from trips.api import CorridorView, HealthView, PlacesView, TripView

urlpatterns = [
    path("api/health", HealthView.as_view()),
    path("api/places", PlacesView.as_view()),
    path("api/trips", TripView.as_view()),
    path("api/corridor", CorridorView.as_view()),
]
