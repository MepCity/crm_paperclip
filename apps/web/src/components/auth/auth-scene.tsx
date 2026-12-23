import "./auth.css";

import type { ReactNode } from "react";
import { LanguageChoice } from "./language-choice";
import { Skyline } from "./skyline";

/** Longer names step down in size so that they keep to two or three lines. */
function nameSize(name: string): "short" | "medium" | "long" {
  if (name.length <= 14) return "short";
  return name.length <= 30 ? "medium" : "long";
}

/**
 * Frame of every signed-out page: the city of the product with the form as its one white
 * building. `name` is the product, or on a customer portal the customer's own portal name.
 */
export function AuthScene({
  name,
  tagline,
  languageChoice = true,
  children,
}: {
  name: string;
  tagline: string;
  languageChoice?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="auth-page">
      <Skyline />
      <header className="auth-brand">
        <h1 data-size={nameSize(name)}>{name}</h1>
        <p>{tagline}</p>
      </header>
      <main className="auth-tower">
        <div className="auth-room">{children}</div>
        <div className="auth-facade" aria-hidden="true" />
      </main>
      <footer className="auth-street">{languageChoice && <LanguageChoice />}</footer>
    </div>
  );
}

/** Heading and optional lead text at the top of the form. */
export function AuthTitle({ children, intro }: { children: ReactNode; intro?: ReactNode }) {
  return (
    <div className="auth-title">
      <h2>{children}</h2>
      {intro && <p>{intro}</p>}
    </div>
  );
}
