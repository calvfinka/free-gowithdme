// Satu-satunya berkas yang perlu diubah untuk menyambung ke situs induk dan AI.
window.SX_CONFIG = {
  SITE: "https://gowithdme.com",
  // Event: "live" = Supabase langsung (event baru muncul seketika), lalu EVENTS_URL, lalu salinan data/.
  //        "static" = EVENTS_URL dulu (tanpa egress Supabase, tertunda sampai ±1 jam), Supabase hanya cadangan.
  EVENTS_SOURCE: "live",
  // Kunci anon (publik) yang sama dengan js/config.js di situs utama; akses dijaga RLS. Jangan taruh service role key di sini.
  SUPABASE_URL: "https://jhqkylnqvhrljpaknjcg.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_WEpourxfk4IKga2XyxKucQ_hkmxuJnY",
  // Halaman artis (repo gowithdme-artis). {slug} diganti slug artis. SESUAIKAN bila alamat halaman artis berbeda.
  ARTIST_URL: "https://artis.gowithdme.com/{slug}",
  // Blog sudah pindah ke subdomain sendiri.
  BLOG_URL: "https://blog.gowithdme.com",
  // Sumber cadangan (GitHub Pages mengirim CORS terbuka). Gagal -> pakai salinan di data/.
  EVENTS_URL: "data/events.json",
  POSTS_URL:  "data/posts.json",
  // Daftar tulisan blog terbaru (dibangun repo gowithdme-blog tiap tulisan terbit). Isi lengkap diambil dari POSTS_URL bila ada, kalau tidak dipakai cuplikan indeks.
  BLOG_INDEX_URL: "data/blog-index.json",
  // Worker AI yang sama dengan ai.gowithdme.com (repo "ai", folder worker/). Mode "search" menjawab ringkas dari hasil pencarian.
  // Kosong atau gagal = tab AI memakai ringkasan lokal (tabel hasil teratas), tanpa error.
  AI_ENDPOINT: "",
  // Lanjut ngobrol: ai.gowithdme.com/?q=...&mode=gunung|konser|trip membuka chat baru dengan pertanyaan itu.
  AI_CHAT_URL: "https://ai.gowithdme.com/",
  AI_TIMEOUT_MS: 25000,
  CACHE_MIN: 5,
  AI_CACHE_MIN: 15,
  PER_PAGE: 10,
  SUGGEST: [
    ["Konser", "Konser terdekat di Bandung bulan ini"],
    ["Gunung", "Gunung apa yang cocok untuk pemula?"],
    ["Festival", "Festival musik akhir tahun 2026"],
    ["Blog", "Tips nonton konser bareng teman"]
  ]
};
