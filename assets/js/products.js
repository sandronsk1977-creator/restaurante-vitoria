/**
 * products.js
 * Cadastro centralizado de produtos, categorias e configurações do restaurante.
 * Para alterar nomes, preços, descrições ou fotos, edite apenas este arquivo.
 */
(function () {
  "use strict";

  const CONFIG = {
    name: "Restaurante Vitória",
    slogan: "Sabor que acolhe, qualidade que fica!",
    whatsappNumber: "5562981668576",
    whatsappDisplay: "+55 (62) 98166-8576",
    whatsappUrl: "https://wa.me/5562981668576",
    // Configuráveis em um único lugar:
    city: "Goiânia - GO",
    address: "R. Orquídea, 175 - St. Dona Iris, Trindade - GO, 75380-000",
    hours: "Todos os dias, das 09h às 15h",
    verse: {
      reference: "Colossenses 3:23-24",
      text:
        "E tudo o que fizerem, façam de todo o coração, como para o Senhor, e não para os homens, sabendo que receberão do Senhor a recompensa da herança, pois a Cristo, o Senhor, vocês servem.",
    },
  };

  const CATEGORIES = [
    { id: "todos", label: "Todos" },
    { id: "executivos", label: "Executivos" },
    { id: "porcoes", label: "Porções" },
    { id: "adicionais", label: "Adicionais" },
  ];

  const PRODUCTS = [
    {
      id: "file-frango",
      name: "Filé de Frango",
      category: "executivos",
      price: 18,
      image: "assets/images/file-frango.webp",
      alt: "Prato de frango grelhado com arroz, batatas fritas e molho",
      description: "Arroz branco, feijão de caldo, batata frita, farofa e salada.",
      allowAddons: true,
    },
    {
      id: "bife-acebolado",
      name: "Bife Acebolado",
      category: "executivos",
      price: 18,
      image: "assets/images/bife-acebolado.webp",
      alt: "Bife grelhado servido em prato de cerâmica com guarnição",
      description: "Arroz branco, feijão de caldo, batata frita, farofa e salada.",
      allowAddons: true,
    },
    {
      id: "frango-milanesa",
      name: "Filé de Frango à Milanesa",
      category: "executivos",
      price: 18,
      image: "assets/images/frango-milanesa.webp",
      alt: "Frango empanado e frito servido com molho",
      description: "Arroz branco, feijão de caldo, batata palha, farofa e salada.",
      allowAddons: true,
    },
    {
      id: "bife-cavalo",
      name: "Bife à Cavalo",
      category: "executivos",
      price: 20,
      image: "assets/images/bife-cavalo.webp",
      alt: "Prato com carne, feijão e ovo frito",
      description: "Arroz branco, feijão de caldo, batata frita, farofa, ovo e salada.",
      allowAddons: true,
    },
    {
      id: "strogonoff",
      name: "Strogonoff de Carne ou Frango",
      category: "executivos",
      price: 20,
      image: "assets/images/strogonoff.webp",
      alt: "Prato com arroz branco e strogonoff cremoso com molho",
      description: "Arroz branco, batata palha e salada.",
      allowAddons: true,
      options: [
        {
          id: "proteina",
          label: "Escolha a proteína",
          required: true,
          values: [
            { id: "carne", label: "Carne" },
            { id: "frango", label: "Frango" },
          ],
        },
      ],
    },
    {
      id: "strogonoff-camarao",
      name: "Strogonoff de Camarão",
      category: "executivos",
      price: 30,
      image: "assets/images/strogonoff-camarao.webp",
      alt: "Camarão com molho cremoso servido com arroz",
      description: "Arroz branco, batata palha e salada.",
      allowAddons: true,
    },
    {
      id: "tilapia",
      name: "Filé de Tilápia",
      category: "executivos",
      price: 30,
      image: "assets/images/tilapia.webp",
      alt: "Filé de peixe frito servido em prato branco",
      description: "Arroz branco, feijão de caldo, batata frita, farofa e salada.",
      allowAddons: true,
    },
    {
      id: "parmegiana",
      name: "Parmegiana (Frango ou Bovino)",
      category: "executivos",
      price: 25,
      image: "assets/images/parmegiana.webp",
      alt: "Prato de frango com queijo e molho de tomate",
      description:
        "Arroz branco, molho vermelho, presunto, mussarela, batata frita e salada.",
      allowAddons: true,
      options: [
        {
          id: "proteina",
          label: "Escolha a proteína",
          required: true,
          values: [
            { id: "frango", label: "Frango" },
            { id: "bovino", label: "Bovino" },
          ],
        },
      ],
    },
    {
      id: "tropeiro",
      name: "Tropeiro",
      category: "porcoes",
      price: 20,
      image: "assets/images/tropeiro.webp",
      alt: "Porção de feijão tropeiro com carne em prato branco",
      description: "Feijão tropeiro preparado no estilo da casa, para compartilhar.",
      allowAddons: false,
    },
    {
      id: "frango-passarinho",
      name: "Frango a Passarinho",
      category: "porcoes",
      price: 25,
      image: "assets/images/frango-passarinho.webp",
      alt: "Porção de pedaços de frango frito crocante",
      description: "Pedaços de frango bem crocantes, servidos com limão.",
      allowAddons: false,
    },
    {
      id: "batata-frita",
      name: "Batata Frita",
      category: "porcoes",
      price: 20,
      image: "assets/images/batata-frita.webp",
      alt: "Cesta de batatas fritas crocantes",
      description: "Porção generosa de batatas fritas crocantes.",
      allowAddons: false,
    },
    {
      id: "ovo-frito",
      name: "Ovo Frito",
      category: "adicionais",
      price: 2,
      image: "assets/images/ovo-frito.webp",
      alt: "Ovo frito fresco em prato branco",
      description: "Ovo frito para completar seu prato.",
      allowAddons: false,
    },
    {
      id: "batata-frita-adicional",
      name: "Batata Frita",
      category: "adicionais",
      price: 3,
      image: "assets/images/batata-frita.webp",
      alt: "Porção pequena de batatas fritas",
      description: "Porção extra de batata frita.",
      allowAddons: false,
    },
    {
      id: "feijao-tropeiro-adicional",
      name: "Feijão Tropeiro",
      category: "adicionais",
      price: 4,
      image: "assets/images/tropeiro.webp",
      alt: "Porção extra de feijão tropeiro",
      description: "Porção extra de feijão tropeiro.",
      allowAddons: false,
    },
  ];

  const money = (value) =>
    Number(value || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });

  const getProduct = (id) => PRODUCTS.find((product) => product.id === id);
  const addons = () => PRODUCTS.filter((product) => product.category === "adicionais");

  window.RV = Object.assign(window.RV || {}, {
    CONFIG,
    CATEGORIES,
    PRODUCTS,
    addons,
    getProduct,
    money,
  });
})();
