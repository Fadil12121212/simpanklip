import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SimpanKlip — Media & Video Studio",
    short_name: "SimpanKlip",
    description:
      "Toolkit media dan video serba ada oleh mrfdl (https://github.com/Fadil12121212).",
    start_url: "/",
    display: "standalone",
    background_color: "#09090B",
    theme_color: "#E11D48",
    icons: [
      {
        src: "/icon",
        sizes: "32x32",
        type: "image/png",
      },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
