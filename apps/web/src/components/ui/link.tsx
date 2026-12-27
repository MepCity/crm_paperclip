"use client";

import NextLink, { type LinkProps as NextLinkProps, useLinkStatus } from "next/link";
import { type Ref, useState } from "react";
import {
  Link as AriaLink,
  type LinkProps as AriaLinkProps,
  composeRenderProps,
} from "react-aria-components";
import { buttonSizeClass, type buttonSizes, buttonStyles } from "./button-styles";
import { laterModuleProps, type ModuleKey, useLaterModule } from "./later-module";

export type LinkVariant =
  | "text"
  | "body"
  | "rail"
  | "railNested"
  | "icon"
  | keyof typeof buttonStyles;

export interface LinkProps extends Omit<AriaLinkProps, "render"> {
  ref?: Ref<HTMLAnchorElement>;
  "aria-current"?: "page";
  href: string;
  variant?: LinkVariant;
  size?: keyof typeof buttonSizes;
  /**
   * By default the target is fetched ahead when somebody turns to the link. A page has fifty to a
   * hundred links in sight; asking for all of them kept the server from what the page itself needs.
   */
  prefetch?: NextLinkProps["prefetch"];
  replace?: boolean;
  scroll?: boolean;
  laterModule?: ModuleKey;
}

/** Marks the document while the next page is on its way; globals.css draws the progress bar. */
function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span hidden data-link-pending="" /> : null;
}

const linkBase =
  "outline-none motion-safe:transition-colors data-focus-visible:ring-2 data-focus-visible:ring-focus-ring " +
  "data-focus-visible:ring-offset-2 data-disabled:opacity-50 data-disabled:cursor-not-allowed";

export function Link({
  variant = "text",
  size = "md",
  className,
  prefetch,
  replace,
  scroll,
  laterModule,
  ref: forwardedRef,
  onPress,
  ...props
}: LinkProps) {
  const [near, setNear] = useState(false);
  const laterRef = useLaterModule(laterModule, forwardedRef);
  const variantClasses =
    variant === "rail" || variant === "railNested"
      ? `flex items-center ${variant === "railNested" ? "gap-(--size-rail-nested-label-gap)" : "gap-(--size-rail-label-gap)"} h-(--size-rail-row-height) rounded-md px-(--size-rail-inset) text-md ${props["aria-current"] === "page" ? "bg-rail-item-active text-rail-item-active-text font-semibold" : "text-rail-text font-normal data-hovered:bg-rail-surface-raised"}`
      : variant === "icon"
        ? "inline-flex items-center justify-center rounded-md text-text-muted data-hovered:bg-surface-hover"
        : variant === "text"
          ? "text-primary rounded-sm data-hovered:underline"
          : variant === "body"
            ? "rounded-sm text-text"
            : `inline-flex shrink-0 whitespace-nowrap items-center justify-center ${variant.startsWith("record") ? "" : "font-semibold"} rounded-md ${buttonStyles[variant]} ${buttonSizeClass(variant, size)}`;

  return (
    <AriaLink
      {...props}
      {...(laterModule ? laterModuleProps(laterModule) : {})}
      href={laterModule ? undefined : props.href}
      ref={laterRef}
      onPress={laterModule ? undefined : onPress}
      className={composeRenderProps(
        className,
        (extra) => `${linkBase} ${variantClasses} ${extra ?? ""}`,
      )}
      render={(domProps, renderProps) =>
        "href" in domProps && !renderProps.isDisabled && !laterModule ? (
          <NextLink
            {...domProps}
            prefetch={prefetch === undefined && !near ? false : prefetch}
            replace={replace}
            scroll={scroll}
            onMouseEnter={(event) => {
              setNear(true);
              domProps.onMouseEnter?.(event);
            }}
            onTouchStart={(event) => {
              setNear(true);
              domProps.onTouchStart?.(event);
            }}
            onFocus={(event) => {
              setNear(true);
              domProps.onFocus?.(event);
            }}
          >
            {domProps.children}
            <LinkPending />
          </NextLink>
        ) : (
          <span
            {...domProps}
            tabIndex={laterModule ? 0 : domProps.tabIndex}
            role={laterModule ? "link" : domProps.role}
            aria-disabled={
              laterModule
                ? "true"
                : ((domProps as Record<string, unknown>)["aria-disabled"] as
                    | boolean
                    | "true"
                    | "false"
                    | undefined)
            }
            data-later-module={
              laterModule ??
              ((domProps as Record<string, unknown>)["data-later-module"] as string | undefined)
            }
            title={domProps.title}
          />
        )
      }
    />
  );
}
