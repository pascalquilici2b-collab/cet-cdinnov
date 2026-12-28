// Existing action pictograms plus the official CDInnov pictograms. No user-provided markup.
const paths:Record<string,string>={
    'arrow-left':'<path d="m12 19-7-7 7-7M5 12h14"/>',
    database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/>',
    cloud:'<path d="M20 16a4 4 0 0 0-2-7.5A6 6 0 0 0 6.4 7a5 5 0 0 0 .6 10h2"/>',
    'cloud-check':'<path d="M20 12a4 4 0 0 0-2-3.5A6 6 0 0 0 6.4 7a5 5 0 0 0 .6 10h3"/><path d="m14 17 3 3 5-6"/>',
    tag:'<path d="M20.5 13.5 13.5 20.5a2 2 0 0 1-3 0L2 12V2h10l8.5 8.5a2 2 0 0 1 0 3Z"/><circle cx="7" cy="7" r="1"/>',
    folders:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 7v7m5-7v10m5-10v4"/>',
    wallet:'<rect x="2" y="6" width="20" height="14" rx="3"/><path d="M2 10h20"/><circle cx="17" cy="14" r="1.4"/>',
    'id-card':'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="1.6"/><path d="M5.5 16v-.5a2.5 2.5 0 0 1 5 0v.5M13 10h5m-5 4h5"/>',
    movements:'<path d="M7 7h13M7 7l3-3M7 7l3 3M17 17H4m13 0l-3 3m3-3l-3-3"/>',
    stamp:'<path d="M5 17h14v4H5zM8 17v-3c0-2 2-3 2-5V5a2 2 0 0 1 4 0v4c0 2 2 3 2 5v3M3 21h18"/>',
    receipt:'<path d="M6 3h9l4 4v14l-3-2-3 2-3-2-4 2V3Z"/><path d="M14 3v5h5M9 12h7M9 16h4"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    minus:'<path d="M5 12h14"/>',
    bank:'<path d="M3 21h18M5 21V10M19 21V10M3 10l9-6 9 6M9 21v-6h6v6"/>',
    alert:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/>',
    upload:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5M12 3v12"/>',
    save:'<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
    print:'<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"/>',
    edit:'<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
    trash:'<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>',
    check:'<path d="M20 6 9 17l-5-5"/>',
    close:'<path d="M18 6 6 18M6 6l12 12"/>',
    info:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    refresh:'<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
    inbox:'<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.5z"/>',
    sunrise:'<path d="M2 19h20M4 15h1m14 0h1M5 8l2 2m10 0 2-2M8 15a4 4 0 0 1 8 0M12 8V2m-3 3 3-3 3 3"/>',
    sunset:'<path d="M2 19h20M4 15h1m14 0h1M5 8l2 2m10 0 2-2M8 15a4 4 0 0 1 8 0M12 2v6m-3-3 3 3 3-3"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    agenda:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M7 14h3M14 17h3"/>',
    'expense-note':'<path d="M4 2h11l5 5v15H4z"/><path d="M15 2v5h5M8 13h8M8 17h6M8 9h3"/>',
    calendar:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    chevL:'<path d="M15 18l-6-6 6-6"/>',
    chevR:'<path d="M9 18l6-6-6-6"/>',
    file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    map:'<path d="M9 20l-5.5 2.7A1 1 0 0 1 2 22V6l7-3 6 3 5.5-2.7A1 1 0 0 1 22 4v16l-7 3-6-3z"/><path d="M9 3v17M15 6v17"/>',
    copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    lock:'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    mail:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/>',
    logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    settings:'<path d="m9 3-1 3-3 1-2 3 2 2-1 3 2 3 3-1 2 4h3l1-3 3-1 2-3-2-2 1-3-2-3-3 1-2-4Z"/><circle cx="12" cy="12" r="3"/>',
    cash:'<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    meal:'<path d="M6 2v7a2 2 0 0 0 4 0V2M8 9v13"/><path d="M16 2c-2 0-3 2-3 5s1 4 3 4v11"/>',
    bed:'<path d="M2 4v16M2 12h20v8M2 12V8h13a3 3 0 0 1 3 3v1"/><circle cx="7" cy="9" r="1.4"/>',
    plane:'<path d="M10.2 9 3 11l2 2 3-.6 3 3-1 4 2 1 2.5-5 5-1.2a1.6 1.6 0 1 0-1.5-2.7L18 11l1-6-2-.5-3.5 4.5z"/>',
    bus:'<rect x="3" y="5" width="18" height="11" rx="2"/><path d="M3 11h18M7 16v2M17 16v2"/><circle cx="7.5" cy="13.5" r="1"/><circle cx="16.5" cy="13.5" r="1"/>',
    parking:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    road:'<path d="M5 20 8 4M19 20 16 4M12 5v2M12 11v2M12 17v2"/>',
    fuel:'<path d="M3 22V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v17M2 22h14M3 12h10"/><path d="M14 9h2.5L19 11v6a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
    car:'<path d="M3 13l2-5.2A2 2 0 0 1 6.9 6.5h10.2A2 2 0 0 1 19 7.8L21 13v5h-2M3 18v-5m0 5h2m14 0H7"/><circle cx="7.5" cy="16.5" r="1.6"/><circle cx="16.5" cy="16.5" r="1.6"/>'
  };
paths["home"]="<path d=\"M3 21V8h7v13m0-16h10v16M1 21h22M6 11v1m0 3v1m7-7h4m-4 4h4m-4 4h4\"></path>";
paths["user"]="<circle cx=\"12\" cy=\"8\" r=\"4\"></circle><path d=\"M4 21v-1a8 8 0 0 1 16 0v1\"></path>";
paths["team"]="<circle cx=\"12\" cy=\"7\" r=\"3\"></circle><path d=\"M6 21v-4a6 6 0 0 1 12 0v4M4 6a3 3 0 0 0 0 6m16-6a3 3 0 0 1 0 6M1 20v-4m22 4v-4\"></path>";
paths["chart"]="<path d=\"M3 3v18h18M7 16v-4m5 4V9m5 7V5M6 7l5-3 4 1 6-3\"></path>";
paths["shield"]="<path d=\"m12 2 8 3v7c0 5-8 10-8 10S4 17 4 12V5Z\"></path><path d=\"m8 12 3 3 5-6\"></path>";
paths["compass"]="<circle cx=\"12\" cy=\"12\" r=\"9\"></circle><path d=\"m16 8-2.5 5.5L8 16l2.5-5.5Z\"></path>";
paths["contact"]="<rect x=\"2\" y=\"5\" width=\"20\" height=\"14\" rx=\"1\"></rect><path d=\"m2 6 10 8L22 6\"></path>";
paths["territory"]="<path d=\"m3 18 5-10 4 7 3-5 6 8H3Zm9-13 2-2 2 2\"></path><path d=\"M3 22h18\"></path>";
export function markup(name:string):string {return `<svg class="cdi-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]||paths.file}</svg>`;}
