export default function App() {
  return (
    <main>
      <strong>이어온</strong>
      <section>
        <svg width="104" height="54" viewBox="0 0 104 54" aria-hidden="true">
          <path d="M4 28 Q26 -16 52 28 T100 28" fill="none" stroke="#126557" strokeWidth="7" strokeLinecap="round"/>
          <circle cx="52" cy="28" r="9" fill="#ffc339"/>
        </svg>
        <h1>어제의 나에게<br/>인수인계받다.</h1>
        <p>아직 저장된 작업이 없어요.</p>
      </section>
      <footer>이어온 데스크톱 · {window.ieoon.platform === 'darwin' ? 'macOS' : window.ieoon.platform}</footer>
    </main>
  )
}
