/** Solid pictograms drawn for the dashboard, one per kind of event. Always next to a text label. */
const shapes={
  leave:<><path d="M2.6 13.4C2 7.6 6.2 3 11.6 2.6c5.4-.4 9.9 3.4 10.2 9.2-1.6-1-3.2-.9-4.7.4-1.7-1-3.3-.9-4.8.4-1.7-1-3.3-.9-4.9.4-1.6-1-3.2-.9-4.8.4Z"/><path d="M11.9 13.2 13 20M7 21.4h11.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></>,
  trip:<><path fillRule="evenodd" d="M4.6 7.4h14.8A2.6 2.6 0 0 1 22 10v8.4a2.6 2.6 0 0 1-2.6 2.6H4.6A2.6 2.6 0 0 1 2 18.4V10a2.6 2.6 0 0 1 2.6-2.6ZM6.3 7.4v13.6h1.5V7.4Zm9.9 0v13.6h1.5V7.4Z"/><path d="M8.8 7V5.2c0-1 .7-1.7 1.7-1.7h3c1 0 1.7.7 1.7 1.7V7" fill="none" stroke="currentColor" strokeWidth="1.8"/></>,
  pending:<><path fillRule="evenodd" d="M5.4 2h8L18.5 7.1v3.5l-7 7V22H5.4A2.4 2.4 0 0 1 3 19.6V4.4A2.4 2.4 0 0 1 5.4 2ZM6.8 8.4v1.7h5.4V8.4Zm0 4.2v1.7h3.6v-1.7Z"/><path d="m20 11.5 2.3 2.3a.8.8 0 0 1 0 1.1L15.9 21.3l-3.1.8a.5.5 0 0 1-.6-.6l.8-3.1 6-6.9a.7.7 0 0 1 1 0Z"/></>,
};
export type GlyphName=keyof typeof shapes;
export function DashboardGlyph({name}:{name:GlyphName}){
  return <svg className="db-glyph" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false">{shapes[name]}</svg>;
}
