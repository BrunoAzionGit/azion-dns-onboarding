// Parser XML mínimo para as respostas da API Query do EC2. O runtime das Functions não tem
// DOMParser e o SDK da AWS é pesado demais para o bundle, então só tratamos o que o EC2 devolve:
// elementos aninhados com texto, sem CDATA nem atributos relevantes.

export type XmlNode = { name: string; text: string; children: XmlNode[] };

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : ENTITIES[e.toLowerCase()],
  );

export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: '#root', text: '', children: [] };
  const stack = [root];
  const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w:.-]*)[^>]*?(\/?)>|([^<]+)/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const [, closing, name, selfClosing, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      top.text += decode(text);
    } else if (name && closing) {
      if (top.name !== name) throw new Error(`XML malformado: </${name}> inesperado`);
      top.text = top.text.trim();
      stack.pop();
    } else if (name) {
      const node: XmlNode = { name: name.replace(/^.*:/, ''), text: '', children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  if (stack.length !== 1) throw new Error('XML malformado: elementos não fechados');
  return root.children[0] ?? root;
}

export const child = (n: XmlNode | undefined, name: string) => n?.children.find((c) => c.name === name);
export const text = (n: XmlNode | undefined, name: string) => child(n, name)?.text ?? '';
/** Itens de uma lista do EC2: <set><item>…</item><item>…</item></set> */
export const items = (n: XmlNode | undefined, setName: string) =>
  child(n, setName)?.children.filter((c) => c.name === 'item') ?? [];
