import { Component, type ReactNode } from 'react'

/** Keeps the form and route details usable when the map cannot run. */
export class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="map map-failed" role="alert">
        <p>The map could not load. Route details are still available. Reload to try again.</p>
      </div>
    )
  }
}
