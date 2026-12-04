import { describe,it,expect } from "vitest";
import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { publicCatalogProduct } from "@/lib/api/publicCatalog";
import { GET as product } from "@/app/api/products/[id]/route";
import { GET as catalog } from "@/app/api/products/route";
describe("service-role catalog projection",()=>{
 it("does not leak costs or new private columns through product or variant projections",()=>{
  const p:any={id:"fixture",name:"Fixture",sku:"Fixture",is_active:true,cost_price:700,barcode:"private-barcode",future_internal_field:"secret",
   specs:{socket:"AM5",memory:{supplier_cost:"secret"},shipping:{weight_grams:1200},assembled_shipping:{weight_grams:1800},
    builderParts:{cpu:"cpu-1",motherboard:{warehouse:"secret"},supplier:"secret"},supplier:"secret",
    variations:[{id:"v",name:"Visible",cost_price:700,price:1000,attributes:{Colour:"Black",Supplier:"secret",Capacity:{secret:"private"}}},
     {id:"disabled",name:"Disabled",isActive:false}]},
  };
  const projected=publicCatalogProduct(p);
  const result=JSON.stringify(projected);
  expect(result).not.toMatch(/secret|cost_price|barcode|disabled|weight_grams|supplier/i);
  expect(projected.specs).toMatchObject({socket:"AM5",builderParts:{cpu:"cpu-1"}});
  expect(projected.variations).toMatchObject([{id:"v",price:1000,attributes:{Colour:"Black"}}]);
  expect(projected.specs.variations).toEqual(projected.variations);
 });
 it("provides shopper-facing choices when variants differ in an internal attribute",()=>{
  const p:any={id:"fixture",name:"Fixture",specs:{},variations:[
   {id:"one",name:"First option",attributes:{Colour:"Black",warehouse:"secret"}},
   {id:"two",name:"Second option",attributes:{Colour:"Black",warehouse:"secret"}},
  ]};
  expect(publicCatalogProduct(p).variations.map(v=>v.attributes)).toEqual([
   {Colour:"Black",Configuration:"First option"}, {Colour:"Black",Configuration:"Second option"},
  ]);
 });
 it("enforces active visibility and safe fields in both HTTP endpoints despite privileged repository access",async()=>{
  const id=randomUUID();await db.products.create({id,sku:id,slug:id,name:id,brand:"Fixture",retail_price:1000,cost_price:700,is_active:true,
   specs:{socket:"AM5",shipping:{weight_grams:700},supplier:"warehouse-fixture"}});
  try{
   const response=await product(new NextRequest("http://localhost/api/products/"+id),{params:Promise.resolve({id})});
   const data=await response.json();expect(data.success).toBe(true);expect(data.product.id).toBe(id);expect(data.product).not.toHaveProperty("cost_price");expect(data.product.stockCount).toBe(0);
   expect(data.product.specs).toEqual({socket:"AM5"});
   const collection=await catalog(new NextRequest("http://localhost/api/products?search="+id));const listed=await collection.json();expect(listed.products).toHaveLength(1);expect(listed.products[0]).not.toHaveProperty("cost_price");
   expect(listed.products[0].specs).toEqual({socket:"AM5"});
   expect((await db.products.findById(id))?.specs.shipping).toEqual({weight_grams:700});
   await db.products.update(id,{is_active:false});expect((await product(new NextRequest("http://localhost/api/products/"+id),{params:Promise.resolve({id})})).status).toBe(404);
   expect((await (await catalog(new NextRequest("http://localhost/api/products?search="+id))).json()).products).toEqual([]);
  }finally{await db.products.delete(id);}
 });
});
