export const columns = {
  name:['Product name','Nome','Produto','Name','Nome do produto'], sku:['SKU','Código do produto'],
  barcode:['Barcode','Código de barras','GTIN','EAN'], category:['Category','Categoria'],
  description:['Description','Descrição'], unit:['Unit','Unidade'], stock:['Quantity','Quantidade','Estoque','Stock'],
  cost:['Average cost','Custo médio','Custo','Cost'], costCurrency:['Cost currency','Moeda do custo'],
  price:['Retail price','Preço de venda','Preço','Price'], wholesalePrice:['Wholesale price','Preço de atacado'],
  saleCurrency:['Sale currency','Moeda de venda'], minStock:['Minimum stock','Estoque mínimo'],
  primarySupplierId:['Supplier ID','ID do fornecedor'], unitsPerPackage:['Units per package','Unidades por embalagem'],
  netWeight:['Net weight','Peso líquido'], saleByWeight:['Sold by weight','Venda por peso'],
  document:['Opening document','Documento de abertura'],
} as const
export type Field = keyof typeof columns
