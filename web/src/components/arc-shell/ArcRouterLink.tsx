import { Link } from "react-router-dom";
import type { ArcLinkProps } from "@/components/arc/lib/arc-provider";

export function ArcRouterLink({ href, ...props }: ArcLinkProps) {
  const isExternal =
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:") ||
    href.startsWith("tel:");

  if (isExternal) {
    return <a href={href} {...props} />;
  }

  return <Link to={href} {...props} />;
}
