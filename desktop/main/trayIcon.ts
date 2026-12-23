import { nativeImage } from 'electron'

// 화면의 물결과 점을 단색으로 줄인 그림이다. macOS가 메뉴 막대 색에 맞춰 칠한다.
const small = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAAiUlEQVR42mNgGFEgAYgbgNiBEkPmA/F/JJxAjiEBUM3voS76DzWYJCAANeA/kpcUoOIFUCxAjEHYXIBsOMylAsS6RgFJvAAtvP5DxZBBPxDfh1kgAOX0oykiZJACOS7FpgEWww3ERgJyYMO87kCsa/ClsQYklwaQm+KRw2s+JSnfAeqihBFUZAAAZu420YwUNGQAAAAASUVORK5CYII='
const large = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAABBElEQVR42u1W0Q2EIAxlBEa4ETqCIzCCIzgCGzgCIziCIzCCIzDCHZfUxNQeiiLkkr7k/QhJX95rqUoJBALBDkPkEvlGzpHQSsy0EULZ1xbjEmJWdjVjosV9ZCDfQg0xL6awwzPAsy9tpG7RN56cdzWbumOiShU3OHXbCTQlBc1EzHix6d0T7oREj5gTE2hKu2Mz7nKcD+ppdDJwSUCGO+qEmJUp2FSvQoY7JQRp5mnZDc+Il9yJ9+VuZDYz3kPcaWrOnSIr6OrYj6XdufMwQssFDUwxT8RMNYRobNp1CcOPiAMu8sfB/aJ4Jqqh5YJ+ZNfloE+ImVQjAJnApWZMAoHgb/AB2ovZ5/5QZqAAAAAASUVORK5CYII='

export function trayIcon() {
  const icon = nativeImage.createFromDataURL(small)
  icon.addRepresentation({ scaleFactor: 2, dataURL: large })
  icon.setTemplateImage(true)
  return icon
}
