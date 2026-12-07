export function Settings() {
  return (
    <div className="page">
      <h1>Settings</h1>
      <section className="panel">
        <h2>About</h2>
        <dl className="facts">
          <dt>Version</dt>
          <dd className="digits">{__APP_VERSION__}</dd>
          <dt>Licence</dt>
          <dd>GNU General Public License, version 3 or later</dd>
          <dt>Board</dt>
          <dd>Chessground, by Lichess (GPL-3.0-or-later)</dd>
          <dt>Rules of chess</dt>
          <dd>chessops, by Niklas Fiekas (GPL-3.0-or-later)</dd>
          <dt>Pieces</dt>
          <dd>Merida, by Armando Hernandez Marroquin (GPL-2.0-or-later)</dd>
        </dl>
      </section>
    </div>
  );
}
