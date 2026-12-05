import React from "react";

export function BrandLogo({ size = 18, className = "" }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 100 100" className={`block shrink-0 ${className}`} role="img" aria-label="CutFlow">
    <rect x="3" y="3" width="94" height="94" rx="21" fill="#101010" />
    <path fill="white" d="M81 38H66A20 20 0 1 0 66 62H81L65 80A33 33 0 1 1 81 38Z" />
  </svg>;
}
