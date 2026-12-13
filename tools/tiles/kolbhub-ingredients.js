/* Ingredient preview for the active recipe, falling back to today's dinner. */
Tile("kolbhub-ingredients", {
  title:"Ingredients", cat:"Lists & food", cls:"m-kh-ingredients", every:60, size:[12, 10, 8, 6],
  desc:"Ingredients for the cooking session or tonight's approved dinner. Tap to open the checklist.",
  settings:{src:{type:"source", kind:"recipes", label:"Meals source", default:""}, max:{type:"int", label:"Ingredients to show", default:8, min:2, max:30}},
  css:`.m-kh-ingredients{cursor:pointer}.m-kh-ingredients .kh-ing-title{font-size:18px;color:var(--dim);margin-bottom:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m-kh-ingredients .kh-ing-list{display:grid;gap:5px}.m-kh-ingredients .kh-ing{font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m-kh-ingredients .kh-ing b{color:var(--accent);font-weight:600}.m-kh-ingredients .kh-ing-more{font-size:16px;color:var(--dim);margin-top:4px}`,
  render(el){
    const source = this.s.src || "", active = window.kolbhubCookingState && window.kolbhubCookingState(), fallback = tileData(this, khMealUrl("/meal-plan", source, {view:"today"}), 60);
    let recipe = active && active.recipe, dinner = active && active.recipe ? {recipe_id:active.recipe.id, recipe_version_id:active.recipe.recipe_version_id, name:active.recipe.name} : (fallback && fallback.dinner), request = null;
    if (!recipe && dinner && dinner.recipe_id){ request = khMealUrl("/meal-recipe", source, {id:dinner.recipe_id, version:dinner.recipe_version_id || ""}); const loaded = tileData(this, request, 60); recipe = loaded && loaded.recipe; }
    let html = '<h3><span>' + esc(this.name) + '</span></h3>';
    if (recipe){
      const all = Array.isArray(recipe.ingredients) ? recipe.ingredients : [], servings = active && active.recipe === recipe ? active.servings : recipe.servings, max = Math.max(2, Number(this.s.max) || 8);
      html += '<div class="kh-ing-title">' + esc(recipe.name || dinner.name || "Tonight's dinner") + '</div><div class="kh-ing-list">' + all.slice(0, max).map(ingredient => { const amount = [ingredient.quantity, ingredient.unit].filter(Boolean).join(" "); return '<div class="kh-ing">' + (amount ? '<b>' + esc(amount) + '</b> ' : "") + esc(ingredient.name || "Ingredient") + '</div>'; }).join("") + '</div>' + (all.length > max ? '<div class="kh-ing-more">+' + (all.length - max) + ' more</div>' : "");
      el._khRecipe = {recipe_id:recipe.id, recipe_version_id:recipe.recipe_version_id, name:recipe.name};
    } else html += '<div class="empty">' + esc(khMealStatus(fallback) || (dinner ? "Loading ingredients…" : "Choose a meal plan or start cooking to see ingredients.")) + '</div>';
    el.innerHTML = html; el._khSource = source;
    if (!el._khIngredientsTap){ el._khIngredientsTap = true; el.addEventListener("click", () => { if (active && window.kolbhubCookingOpen) { active.view = "ingredients"; cookingSave(); cookingRender(); } else if (el._khRecipe) khMealOpen(el._khSource, el._khRecipe); }); }
  }
});
