import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ShepherdStudy",
    short_name: "ShepherdStudy",
    description: "Scripture-first Bible study with multi-translation search, parallel comparison, original-language interlinear, lexicon, and Knowledge Tree.",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f2e9",
    theme_color: "#395b3f",
    icons: [{ src: "/branding/shepherdstudy_small.png", type: "image/png" }]
  };
}
