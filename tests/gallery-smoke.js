(() => {
  if (!document.body.innerText.includes('GCP-Fluid') || document.querySelectorAll('button').length < 5) {
    throw new Error('A galeria não carregou');
  }
})();
