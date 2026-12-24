"use client";

import { useEffect, useRef, useState } from "react";

/** Page or crop image that shows a message instead of a broken image when the PDF isn't available. */
export function PageImage({ src, alt, className, missingText = "Scan not available" }: { src: string; alt: string; className?: string; missingText?: string }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setFailed(false);
    // The request may have failed before hydration attached onError.
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);
  if (failed) return missingText ? <span className="missing" role="img" aria-label={alt}>{missingText}</span> : null;
  return <img ref={ref} src={src} alt={alt} className={className} onError={() => setFailed(true)} />;
}
