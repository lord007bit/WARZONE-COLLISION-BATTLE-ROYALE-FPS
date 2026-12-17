"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import FatalScreen from "./FatalScreen";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches render/lifecycle exceptions from the game tree and shows
 * `FatalScreen` instead of letting React unmount everything (which leaves the
 * user with a silent black canvas).
 *
 * Must be a class: hooks cannot implement `getDerivedStateFromError`. The
 * component is deliberately the only class in the codebase.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the stack in the dev console; the UI stays readable for the player.
    console.error("[warzone] rendering failed", error, info.componentStack);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    // A renderer that cannot be constructed is a graphics problem, not a React
    // bug: say so instead of showing a generic renderer fault.
    const graphics = error.name === "GameInitError";
    return (
      <FatalScreen
        title={graphics ? "GRAPHICS INITIALISATION FAILED" : "RENDERER FAULT"}
        detail={
          graphics
            ? "The WebGL renderer could not be created. Enable hardware acceleration, close other GPU-heavy tabs and reload."
            : "A rendering error stopped the operation. The simulation was halted to avoid corrupting your progress."
        }
        error={`${error.name}: ${error.message}`}
        onReload={this.reset}
      />
    );
  }
}
